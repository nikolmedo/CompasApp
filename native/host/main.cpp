// compas-vst-host: loads VST3 instruments for Compas in a process of their own, so a plugin that crashes
// takes this helper down and not the app.
//
//   compas-vst-host --scan     reads one module path from stdin, replies with its classes as one JSON event, exits.
//   compas-vst-host --serve    reads commands from stdin, one per line, and writes framed replies to stdout.
//
// Serve commands (numbers in decimal, the path last because it may hold spaces):
//   load <inst> <sampleRate> <maxBlock> <classId> <path>
//   note <inst> <frame> <on|off> <pitch> <velocity 0..1>
//   cc <inst> <frame> <controller> <value 0..1>        MIDI controller, through the plugin's own mapping
//   alloff <inst> <frame>                                 drops notes scheduled from frame on, releases the rest at frame
//   tempo <bpm>
//   render <inst> <frame> <frames>
//   editor <inst>
//   getstate <inst>                                      replies {"event":"state","inst":n,"state":"<base64>"}
//   setstate <inst> <base64>                             replies {"event":"restored","inst":n,"ok":true|false}
//   unload <inst>
//   quit
// A state is base64 of: uint32 LE length + the component's state, then uint32 LE length + the controller's state
// (each as the plugin's own getState writes it). The helper emits {"event":"changed","inst":n} when the plugin reports
// an edit or a new preset, once until the next getstate, so the app knows when to ask.
// `frame` is the sample position on the app's audio clock. Notes and controllers wait until the render that
// covers their frame, so anything sent ahead of time lands on its exact sample.
//
// Plugins may print to stdout themselves (Steinberg's own mda samples do), so the protocol writes to a private
// copy of the original stdout and fd 1 is pointed at stderr before any plugin is loaded.
// Every reply is a frame: uint32 length (little endian, counting what follows), one type byte, payload.
//   type 1: one JSON event, UTF-8.
//   type 2: audio: uint32 inst, uint32 frames, int64 frame, then frames float32 left, frames float32 right.

#include "ui.h"

#include "pluginterfaces/vst/ivstaudioprocessor.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/vst/ivstevents.h"
#include "pluginterfaces/vst/ivstmidicontrollers.h"
#include "pluginterfaces/vst/ivstprocesscontext.h"
#include "public.sdk/source/common/memorystream.h"
#include "public.sdk/source/vst/hosting/eventlist.h"
#include "public.sdk/source/vst/hosting/hostclasses.h"
#include "public.sdk/source/vst/hosting/module.h"
#include "public.sdk/source/vst/hosting/parameterchanges.h"
#include "public.sdk/source/vst/hosting/plugprovider.h"
#include "public.sdk/source/vst/hosting/processdata.h"

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdio>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#else
#include <unistd.h>
#endif

using namespace Steinberg;
using namespace Steinberg::Vst;

namespace {

constexpr int32 kMaxBlockLimit = 8192;

std::string jsonString (const std::string& text)
{
	std::string out = "\"";
	for (unsigned char c : text)
	{
		switch (c)
		{
			case '"': out += "\\\""; break;
			case '\\': out += "\\\\"; break;
			case '\n': out += "\\n"; break;
			case '\r': out += "\\r"; break;
			case '\t': out += "\\t"; break;
			default:
				if (c < 0x20)
				{
					char escaped[8];
					std::snprintf (escaped, sizeof (escaped), "\\u%04x", c);
					out += escaped;
				}
				else
					out += static_cast<char> (c);
		}
	}
	return out + "\"";
}

/**
 * A plugin state larger than this is not handed out (a sampler that stores its samples in its state). Keep in step
 * with MAX_STATE_CHARS in electron/vst.cjs: a longer state line would exceed the app's frame limit, and the app kills
 * a helper that sends an oversized frame. The two parts and their two 4-byte lengths must fit in that many base64
 * characters.
 */
constexpr size_t kMaxStateChars = 4 * 1024 * 1024;
constexpr size_t kMaxStateBytes = kMaxStateChars / 4 * 3 - 8;

const char* kBase64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

std::string toBase64 (const std::vector<char>& bytes)
{
	std::string out;
	out.reserve ((bytes.size () + 2) / 3 * 4);
	size_t i = 0;
	for (; i + 2 < bytes.size (); i += 3)
	{
		uint32_t n = (uint8_t (bytes[i]) << 16) | (uint8_t (bytes[i + 1]) << 8) | uint8_t (bytes[i + 2]);
		for (int shift = 18; shift >= 0; shift -= 6)
			out += kBase64[(n >> shift) & 63];
	}
	if (i < bytes.size ())
	{
		uint32_t n = uint8_t (bytes[i]) << 16;
		if (i + 1 < bytes.size ())
			n |= uint8_t (bytes[i + 1]) << 8;
		out += kBase64[(n >> 18) & 63];
		out += kBase64[(n >> 12) & 63];
		out += i + 1 < bytes.size () ? kBase64[(n >> 6) & 63] : '=';
		out += '=';
	}
	return out;
}

/** Decodes standard base64; false on any character outside it or a broken length. */
bool fromBase64 (const std::string& text, std::vector<char>& out)
{
	if (text.size () % 4 != 0)
		return false;
	out.clear ();
	out.reserve (text.size () / 4 * 3);
	uint32_t n = 0;
	int bits = 0;
	size_t padding = 0;
	for (size_t i = 0; i < text.size (); ++i)
	{
		char c = text[i];
		if (c == '=')
		{
			if (i + 2 < text.size ())
				return false;
			++padding;
			continue;
		}
		if (padding)
			return false;
		const char* at = std::strchr (kBase64, c);
		if (!c || !at)
			return false;
		n = (n << 6) | static_cast<uint32_t> (at - kBase64);
		bits += 6;
		if (bits >= 8)
		{
			bits -= 8;
			out.push_back (static_cast<char> ((n >> bits) & 0xFF));
		}
	}
	return true;
}

void putSize (std::vector<char>& out, size_t size)
{
	for (int i = 0; i < 4; ++i)
		out.push_back (static_cast<char> ((size >> (8 * i)) & 0xFF));
}

// ---- Output -------------------------------------------------------------------------------------------

std::mutex outMutex;
/** The protocol's own copy of the original stdout. Plugins print to stdout too, so fd 1 is sent to stderr. */
FILE* protocol = nullptr;

void claimStdout ()
{
#ifdef _WIN32
	int fd = _dup (_fileno (stdout));
	_dup2 (_fileno (stderr), _fileno (stdout));
	SetStdHandle (STD_OUTPUT_HANDLE, GetStdHandle (STD_ERROR_HANDLE));
	protocol = _fdopen (fd, "wb");
#else
	int fd = dup (STDOUT_FILENO);
	dup2 (STDERR_FILENO, STDOUT_FILENO);
	protocol = fdopen (fd, "wb");
#endif
}

void writeFrame (uint8_t type, const void* a, size_t aSize, const void* b = nullptr, size_t bSize = 0, const void* c = nullptr,
                 size_t cSize = 0)
{
	std::lock_guard<std::mutex> lock (outMutex);
	uint32_t length = static_cast<uint32_t> (1 + aSize + bSize + cSize);
	std::fwrite (&length, 4, 1, protocol);
	std::fwrite (&type, 1, 1, protocol);
	if (aSize)
		std::fwrite (a, 1, aSize, protocol);
	if (bSize)
		std::fwrite (b, 1, bSize, protocol);
	if (cSize)
		std::fwrite (c, 1, cSize, protocol);
	std::fflush (protocol);
}

void emit (const std::string& json)
{
	writeFrame (1, json.data (), json.size ());
}

void emitError (uint32 inst, const std::string& message)
{
	emit ("{\"event\":\"error\",\"inst\":" + std::to_string (inst) + ",\"message\":" + jsonString (message) + "}");
}

// ---- Scan ---------------------------------------------------------------------------------------------

int scan ()
{
	std::string path;
	std::getline (std::cin, path);
	if (!path.empty () && path.back () == '\r')
		path.pop_back ();
	std::string error;
	auto module = VST3::Hosting::Module::create (path, error);
	if (!module)
	{
		emit ("{\"error\":" + jsonString (error.empty () ? "could not load the module" : error) + "}");
		return 1;
	}
	std::string out = "{\"classes\":[";
	bool first = true;
	for (const auto& info : module->getFactory ().classInfos ())
	{
		if (info.category () != kVstAudioEffectClass)
			continue;
		if (!first)
			out += ",";
		first = false;
		out += "{\"id\":" + jsonString (info.ID ().toString ()) + ",\"name\":" + jsonString (info.name ()) +
		       ",\"vendor\":" + jsonString (info.vendor ()) + ",\"version\":" + jsonString (info.version ()) +
		       ",\"subCategories\":" + jsonString (info.subCategoriesString ()) + "}";
	}
	out += "]}";
	emit (out);
	return 0;
}

// ---- Serve --------------------------------------------------------------------------------------------

/** Something to deliver to a plugin at a sample position. */
struct Pending
{
	int64_t frame;
	enum Kind { NoteOn, NoteOff, Param } kind;
	int16 pitch = 0;
	float velocity = 0;
	ParamID param = 0;
	ParamValue value = 0;
};

/**
 * Receives parameter edits made in the plugin's own editor, to hand them to its processor at the next render, and
 * tells the app once that the plugin's state changed (an edit, a new preset) so it can ask for the new state.
 */
class EditHandler : public IComponentHandler, public IComponentHandler2
{
public:
	uint32 inst = 0;

	tresult PLUGIN_API beginEdit (ParamID) override { return kResultOk; }
	tresult PLUGIN_API performEdit (ParamID id, ParamValue value) override
	{
		{
			std::lock_guard<std::mutex> lock (mutex);
			edits.emplace_back (id, value);
		}
		markChanged ();
		return kResultOk;
	}
	tresult PLUGIN_API endEdit (ParamID) override { return kResultOk; }
	tresult PLUGIN_API restartComponent (int32) override
	{
		markChanged ();
		return kResultOk;
	}
	tresult PLUGIN_API setDirty (TBool state) override
	{
		if (state)
			markChanged ();
		return kResultOk;
	}
	tresult PLUGIN_API requestOpenEditor (FIDString) override { return kResultFalse; }
	tresult PLUGIN_API startGroupEdit () override { return kResultOk; }
	tresult PLUGIN_API finishGroupEdit () override { return kResultOk; }

	/** Called before a state is read: the next change is news again. */
	void readingState () { changed = false; }

	std::vector<std::pair<ParamID, ParamValue>> take ()
	{
		std::lock_guard<std::mutex> lock (mutex);
		std::vector<std::pair<ParamID, ParamValue>> out;
		out.swap (edits);
		return out;
	}

	tresult PLUGIN_API queryInterface (const TUID iid, void** obj) override
	{
		if (FUnknownPrivate::iidEqual (iid, IComponentHandler::iid) || FUnknownPrivate::iidEqual (iid, FUnknown::iid))
		{
			*obj = static_cast<IComponentHandler*> (this);
			return kResultOk;
		}
		if (FUnknownPrivate::iidEqual (iid, IComponentHandler2::iid))
		{
			*obj = static_cast<IComponentHandler2*> (this);
			return kResultOk;
		}
		*obj = nullptr;
		return kNoInterface;
	}
	// Owned by its instance, which outlives the plugin's use of it.
	uint32 PLUGIN_API addRef () override { return 1000; }
	uint32 PLUGIN_API release () override { return 1000; }

private:
	void markChanged ()
	{
		if (!changed.exchange (true))
			emit ("{\"event\":\"changed\",\"inst\":" + std::to_string (inst) + "}");
	}

	std::mutex mutex;
	std::vector<std::pair<ParamID, ParamValue>> edits;
	std::atomic<bool> changed {false};
};

struct Instance
{
	uint32 id = 0;
	std::string name;
	VST3::Hosting::Module::Ptr module;
	IPtr<PlugProvider> provider;
	IPtr<IComponent> component;
	IPtr<IAudioProcessor> processor;
	IPtr<IEditController> controller;
	IPtr<IMidiMapping> midi;
	EditHandler handler;
	HostProcessData data;
	EventList events;
	ParameterChanges params;
	ProcessContext context {};
	int32 maxBlock = 512;
	std::vector<Pending> pending;
	std::set<int16> held;
	std::vector<float> left, right;
	std::unique_ptr<ui::Editor> editor;
	bool active = false;

	void schedule (const Pending& item)
	{
		auto at = std::upper_bound (pending.begin (), pending.end (), item.frame,
		                            [] (int64_t frame, const Pending& other) { return frame < other.frame; });
		pending.insert (at, item);
	}

	void shutDown ()
	{
		editor.reset ();
		if (active)
		{
			processor->setProcessing (false);
			component->setActive (false);
			active = false;
		}
		data.unprepare ();
		if (controller)
			controller->setComponentHandler (nullptr);
		midi = nullptr;
		controller = nullptr;
		processor = nullptr;
		component = nullptr;
		provider = nullptr;
		module = nullptr;
	}
};

HostApplication hostApplication;
std::map<uint32, std::shared_ptr<Instance>> instances;
std::mutex instancesMutex;
double tempo = 120;

std::shared_ptr<Instance> find (uint32 id)
{
	std::lock_guard<std::mutex> lock (instancesMutex);
	auto it = instances.find (id);
	return it == instances.end () ? nullptr : it->second;
}

/** Runs `work` on the main thread and waits for it: VST3 wants plugins created and destroyed there. */
void onMainThread (std::function<void ()> work)
{
	std::mutex mutex;
	std::condition_variable done;
	bool finished = false;
	ui::post ([&] {
		work ();
		std::lock_guard<std::mutex> lock (mutex);
		finished = true;
		done.notify_one ();
	});
	std::unique_lock<std::mutex> lock (mutex);
	done.wait (lock, [&] { return finished; });
}

/** Asks the plugin for a stereo main output; plugins that refuse keep their own layout. */
void preferStereo (Instance& inst)
{
	int32 inputs = inst.component->getBusCount (kAudio, kInput);
	int32 outputs = inst.component->getBusCount (kAudio, kOutput);
	if (outputs < 1)
		return;
	std::vector<SpeakerArrangement> in (inputs), out (outputs);
	for (int32 i = 0; i < inputs; ++i)
		inst.processor->getBusArrangement (kInput, i, in[i]);
	for (int32 i = 0; i < outputs; ++i)
		inst.processor->getBusArrangement (kOutput, i, out[i]);
	out[0] = SpeakerArr::kStereo;
	inst.processor->setBusArrangements (in.data (), inputs, out.data (), outputs);
}

/**
 * Loaded modules by path, so instances of one plugin share its module. Each module runs its exit code when released,
 * and one instance closing must never run it under another still playing. Main thread only.
 */
std::map<std::string, std::weak_ptr<VST3::Hosting::Module>> modules;

VST3::Hosting::Module::Ptr moduleFor (const std::string& path, std::string& error)
{
	if (auto shared = modules[path].lock ())
		return shared;
	auto module = VST3::Hosting::Module::create (path, error);
	if (module)
		modules[path] = module;
	else
		modules.erase (path);
	return module;
}

/** Ids being loaded on the main thread, and those of them already unloaded by the app. Guarded by instancesMutex. */
std::set<uint32> loading;
std::set<uint32> cancelled;

/**
 * Creates and activates one instance. Runs on the main thread, as VST3 asks, and never on the reader thread: a
 * plugin that takes long to load (a licence check, a large library) must not hold up the renders of the others.
 */
void loadOnMain (uint32 id, double sampleRate, int32 maxBlock, VST3::UID uid, const std::string& path)
{
	auto inst = std::make_shared<Instance> ();
	inst->id = id;
	inst->handler.inst = id;
	inst->maxBlock = maxBlock;
	std::string error;
	[&] {
		inst->module = moduleFor (path, error);
		if (!inst->module)
			return;
		auto factory = inst->module->getFactory ();
		factory.setHostContext (&hostApplication);
		for (const auto& info : factory.classInfos ())
		{
			if (info.ID () != uid)
				continue;
			inst->name = info.name ();
			inst->provider = owned (new PlugProvider (factory, info, true));
			break;
		}
		if (!inst->provider)
		{
			error = "plugin class not found in module";
			return;
		}
		if (!inst->provider->initialize ())
		{
			error = "plugin failed to initialise";
			return;
		}
		inst->component = inst->provider->getComponentPtr ();
		inst->controller = inst->provider->getControllerPtr ();
		inst->processor = FUnknownPtr<IAudioProcessor> (inst->component);
		if (!inst->component || !inst->processor)
		{
			error = "plugin has no audio processor";
			return;
		}
		if (inst->processor->canProcessSampleSize (kSample32) != kResultTrue)
		{
			error = "plugin cannot process 32-bit audio";
			return;
		}
		if (inst->controller)
		{
			inst->controller->setComponentHandler (&inst->handler);
			inst->midi = FUnknownPtr<IMidiMapping> (inst->controller);
		}
		preferStereo (*inst);
		if (inst->component->getBusCount (kAudio, kOutput) > 0)
			inst->component->activateBus (kAudio, kOutput, 0, true);
		if (inst->component->getBusCount (kEvent, kInput) > 0)
			inst->component->activateBus (kEvent, kInput, 0, true);
		ProcessSetup setup {kRealtime, kSample32, maxBlock, sampleRate};
		if (inst->processor->setupProcessing (setup) != kResultOk)
		{
			error = "plugin refused the sample rate or block size";
			return;
		}
		if (!inst->data.prepare (*inst->component, maxBlock, kSample32))
		{
			error = "could not allocate audio buffers";
			return;
		}
		inst->data.inputEvents = &inst->events;
		inst->data.inputParameterChanges = &inst->params;
		inst->data.processContext = &inst->context;
		inst->context.sampleRate = sampleRate;
		if (inst->component->setActive (true) != kResultOk)
		{
			error = "plugin could not be activated";
			return;
		}
		inst->active = true;
		inst->processor->setProcessing (true);
	}();
	if (inst->active)
	{
		inst->left.assign (maxBlock, 0);
		inst->right.assign (maxBlock, 0);
	}
	bool dropped = false;
	{
		std::lock_guard<std::mutex> lock (instancesMutex);
		loading.erase (id);
		dropped = cancelled.erase (id) > 0;
		if (inst->active && !dropped)
			instances[id] = inst;
	}
	if (!inst->active)
	{
		inst->shutDown ();
		emitError (id, error.empty () ? "could not load the module" : error);
		return;
	}
	if (dropped)
	{
		inst->shutDown ();
		emit ("{\"event\":\"unloaded\",\"inst\":" + std::to_string (id) + "}");
		return;
	}
	// A plugin may report changes while it activates; those are not edits, and the flag must not stay latched by them.
	inst->handler.readingState ();
	// A controller alone does not mean a window: plugins without a custom GUI return no view.
	bool hasEditor = false;
	if (inst->controller)
	{
		IPtr<IPlugView> view = owned (inst->controller->createView (ViewType::kEditor));
		hasEditor = view != nullptr;
	}
	emit ("{\"event\":\"loaded\",\"inst\":" + std::to_string (id) + ",\"name\":" + jsonString (inst->name) +
	      ",\"editor\":" + (hasEditor ? "true" : "false") + "}");
}

/** Checks a load request on the reader thread and hands it to the main thread; the reply comes from there. */
void load (uint32 id, double sampleRate, int32 maxBlock, const std::string& classId, const std::string& path)
{
	auto uid = VST3::UID::fromString (classId);
	if (!uid || sampleRate < 8000 || sampleRate > 384000 || maxBlock < 16 || maxBlock > kMaxBlockLimit)
	{
		emitError (id, "bad load request");
		return;
	}
	bool taken = false;
	{
		std::lock_guard<std::mutex> lock (instancesMutex);
		taken = instances.count (id) > 0 || loading.count (id) > 0;
		if (!taken)
			loading.insert (id);
	}
	if (taken)
	{
		emitError (id, "instance already loaded");
		return;
	}
	VST3::UID classUid = *uid;
	ui::post ([=] { loadOnMain (id, sampleRate, maxBlock, classUid, path); });
}

/** Releases an instance on the app's request. The reader thread only forgets it; the main thread shuts it down. */
void unloadAsync (uint32 id)
{
	std::shared_ptr<Instance> inst;
	{
		std::lock_guard<std::mutex> lock (instancesMutex);
		if (loading.count (id))
		{
			// Still loading: loadOnMain shuts it down when it finishes.
			cancelled.insert (id);
			return;
		}
		auto it = instances.find (id);
		if (it == instances.end ())
			return;
		inst = it->second;
		instances.erase (it);
	}
	ui::post ([inst, id] {
		inst->shutDown ();
		emit ("{\"event\":\"unloaded\",\"inst\":" + std::to_string (id) + "}");
	});
}

/** Releases an instance and waits for it, when the helper is quitting. */
void unload (uint32 id)
{
	std::shared_ptr<Instance> inst;
	{
		std::lock_guard<std::mutex> lock (instancesMutex);
		auto it = instances.find (id);
		if (it == instances.end ())
			return;
		inst = it->second;
		instances.erase (it);
	}
	onMainThread ([&] { inst->shutDown (); });
	emit ("{\"event\":\"unloaded\",\"inst\":" + std::to_string (id) + "}");
}

void openEditor (uint32 id)
{
	auto inst = find (id);
	if (!inst)
		return;
	ui::post ([inst] {
		if (inst->editor)
		{
			inst->editor->focus ();
			return;
		}
		if (!inst->controller)
		{
			emitError (inst->id, "plugin has no editor");
			return;
		}
		IPtr<IPlugView> view = owned (inst->controller->createView (ViewType::kEditor));
		if (!view)
		{
			emitError (inst->id, "plugin has no editor");
			return;
		}
		std::string error;
		std::weak_ptr<Instance> weak = inst;
		inst->editor = ui::openEditor (view, inst->name, [weak] {
			// Destroyed on the next turn of the loop, outside the window's own message handler.
			ui::post ([weak] {
				if (auto alive = weak.lock ())
				{
					alive->editor.reset ();
					emit ("{\"event\":\"editorClosed\",\"inst\":" + std::to_string (alive->id) + "}");
				}
			});
		}, error);
		if (!inst->editor)
			emitError (inst->id, error);
	});
}

/** Reads an instance's state on the main thread, as VST3 asks, and replies with it. */
void getState (uint32 id)
{
	auto inst = find (id);
	if (!inst)
		return;
	ui::post ([inst] {
		inst->handler.readingState ();
		MemoryStream component, controller;
		if (inst->component->getState (&component) != kResultOk)
			component.setSize (0);
		if (inst->controller && inst->controller->getState (&controller) != kResultOk)
			controller.setSize (0);
		size_t total = static_cast<size_t> (component.getSize ()) + static_cast<size_t> (controller.getSize ());
		if (total > kMaxStateBytes)
		{
			emitError (inst->id, "state too large");
			return;
		}
		std::vector<char> bytes;
		bytes.reserve (total + 8);
		putSize (bytes, static_cast<size_t> (component.getSize ()));
		bytes.insert (bytes.end (), component.getData (), component.getData () + component.getSize ());
		putSize (bytes, static_cast<size_t> (controller.getSize ()));
		bytes.insert (bytes.end (), controller.getData (), controller.getData () + controller.getSize ());
		emit ("{\"event\":\"state\",\"inst\":" + std::to_string (inst->id) + ",\"state\":\"" + toBase64 (bytes) + "\"}");
	});
}

/** Splits a state into the component's and the controller's parts; false when the lengths do not add up. */
bool splitState (const std::vector<char>& bytes, std::vector<char>& component, std::vector<char>& controller)
{
	size_t at = 0;
	auto take = [&] (std::vector<char>& part) {
		if (bytes.size () - at < 4)
			return false;
		size_t size = 0;
		for (int i = 0; i < 4; ++i)
			size |= static_cast<size_t> (static_cast<uint8_t> (bytes[at + i])) << (8 * i);
		at += 4;
		if (bytes.size () - at < size)
			return false;
		part.assign (bytes.begin () + at, bytes.begin () + at + size);
		at += size;
		return true;
	};
	return take (component) && take (controller) && at == bytes.size ();
}

/**
 * Restores a state on the main thread, in the order Steinberg's hosting samples use: the component, then the same
 * bytes to the controller as its component state, then the controller's own.
 */
void setState (uint32 id, const std::string& text)
{
	auto inst = find (id);
	if (!inst)
		return;
	auto bytes = std::make_shared<std::vector<char>> ();
	auto component = std::make_shared<std::vector<char>> ();
	auto controller = std::make_shared<std::vector<char>> ();
	if (text.size () > kMaxStateChars ||!fromBase64 (text, *bytes) || !splitState (*bytes, *component, *controller))
	{
		emit ("{\"event\":\"restored\",\"inst\":" + std::to_string (id) + ",\"ok\":false}");
		return;
	}
	ui::post ([inst, component, controller] {
		bool ok = true;
		if (!component->empty ())
		{
			MemoryStream stream (component->data (), static_cast<TSize> (component->size ()));
			ok = inst->component->setState (&stream) == kResultOk;
			if (ok && inst->controller)
			{
				MemoryStream again (component->data (), static_cast<TSize> (component->size ()));
				inst->controller->setComponentState (&again);
			}
		}
		if (ok && inst->controller && !controller->empty ())
		{
			MemoryStream stream (controller->data (), static_cast<TSize> (controller->size ()));
			ok = inst->controller->setState (&stream) == kResultOk;
		}
		emit ("{\"event\":\"restored\",\"inst\":" + std::to_string (inst->id) + ",\"ok\":" + (ok ? "true" : "false") + "}");
	});
}

void render (Instance& inst, int64_t frame, int32 frames)
{
	frames = std::clamp (frames, 1, inst.maxBlock);
	inst.events.clear ();
	inst.params.clearQueue ();
	for (const auto& [param, value] : inst.handler.take ())
	{
		int32 index = 0;
		if (auto* queue = inst.params.addParameterData (param, index))
			queue->addPoint (0, value, index);
	}
	size_t due = 0;
	for (; due < inst.pending.size () && inst.pending[due].frame < frame + frames; ++due)
	{
		const Pending& item = inst.pending[due];
		int32 offset = static_cast<int32> (std::clamp<int64_t> (item.frame - frame, 0, frames - 1));
		if (item.kind == Pending::Param)
		{
			int32 index = 0;
			if (auto* queue = inst.params.addParameterData (item.param, index))
				queue->addPoint (offset, item.value, index);
			continue;
		}
		Event event {};
		event.busIndex = 0;
		event.sampleOffset = offset;
		// `held` follows what the plugin has been given, not what was sent: a loop note's off arrives with its on.
		if (item.kind == Pending::NoteOn)
		{
			inst.held.insert (item.pitch);
			event.type = Event::kNoteOnEvent;
			event.noteOn = {0, item.pitch, 0.f, item.velocity, 0, -1};
		}
		else
		{
			inst.held.erase (item.pitch);
			event.type = Event::kNoteOffEvent;
			event.noteOff = {0, item.pitch, item.velocity, -1, 0.f};
		}
		inst.events.addEvent (event);
	}
	inst.pending.erase (inst.pending.begin (), inst.pending.begin () + due);

	for (int32 bus = 0; bus < inst.data.numInputs; ++bus)
		for (int32 ch = 0; ch < inst.data.inputs[bus].numChannels; ++ch)
			std::memset (inst.data.inputs[bus].channelBuffers32[ch], 0, sizeof (float) * frames);
	inst.data.numSamples = frames;
	inst.context.state = ProcessContext::kTempoValid | ProcessContext::kContTimeValid;
	inst.context.tempo = tempo;
	inst.context.projectTimeSamples = frame;
	inst.context.continousTimeSamples = frame;

	float* left = inst.left.data ();
	float* right = inst.right.data ();
	tresult result = inst.processor->process (inst.data);
	bool ok = result == kResultOk && inst.data.numOutputs > 0 && inst.data.outputs[0].numChannels > 0;
	if (ok)
	{
		const AudioBusBuffers& out = inst.data.outputs[0];
		std::memcpy (left, out.channelBuffers32[0], sizeof (float) * frames);
		std::memcpy (right, out.channelBuffers32[out.numChannels > 1 ? 1 : 0], sizeof (float) * frames);
	}
	else
	{
		std::memset (left, 0, sizeof (float) * frames);
		std::memset (right, 0, sizeof (float) * frames);
	}
	struct
	{
		uint32_t inst;
		uint32_t frames;
		int64_t frame;
	} header {inst.id, static_cast<uint32_t> (frames), frame};
	writeFrame (2, &header, sizeof (header), left, sizeof (float) * frames, right, sizeof (float) * frames);
}

/** Handles one command line on the reader thread, which is the plugins' audio thread. Returns false on quit. */
bool handle (const std::string& line)
{
	std::istringstream in (line);
	std::string command;
	in >> command;
	if (command == "quit")
		return false;
	if (command == "tempo")
	{
		double bpm = 0;
		if (in >> bpm && bpm >= 20 && bpm <= 400)
			tempo = bpm;
		return true;
	}
	uint32 id = 0;
	if (!(in >> id))
		return true;
	if (command == "load")
	{
		double sampleRate = 0;
		int32 maxBlock = 0;
		std::string classId, path;
		in >> sampleRate >> maxBlock >> classId;
		std::getline (in >> std::ws, path);
		load (id, sampleRate, maxBlock, classId, path);
		return true;
	}
	if (command == "unload")
	{
		unloadAsync (id);
		return true;
	}
	if (command == "editor")
	{
		openEditor (id);
		return true;
	}
	if (command == "getstate")
	{
		getState (id);
		return true;
	}
	if (command == "setstate")
	{
		std::string text;
		in >> text;
		setState (id, text);
		return true;
	}
	auto inst = find (id);
	if (!inst)
		return true;
	int64_t frame = 0;
	in >> frame;
	if (command == "render")
	{
		int32 frames = 0;
		if (in >> frames)
			render (*inst, frame, frames);
	}
	else if (command == "note")
	{
		std::string state;
		int pitch = 0;
		float velocity = 0;
		if (!(in >> state >> pitch >> velocity) || pitch < 0 || pitch > 127)
			return true;
		bool on = state == "on";
		Pending item {frame, on ? Pending::NoteOn : Pending::NoteOff};
		item.pitch = static_cast<int16> (pitch);
		item.velocity = std::clamp (velocity, 0.f, 1.f);
		inst->schedule (item);
	}
	else if (command == "cc")
	{
		int controller = 0;
		double value = 0;
		ParamID param = 0;
		if (!(in >> controller >> value) || !inst->midi || controller < 0 || controller > 129)
			return true;
		if (inst->midi->getMidiControllerAssignment (0, 0, static_cast<CtrlNumber> (controller), param) != kResultTrue)
			return true;
		Pending item {frame, Pending::Param};
		item.param = param;
		item.value = std::clamp (value, 0.0, 1.0);
		inst->schedule (item);
	}
	else if (command == "alloff")
	{
		// Notes scheduled ahead (the loop runs ahead of the playhead) are dropped too, so stopping is silent. That
		// drops their note-offs as well, so every note sounding, or starting before `frame`, gets one at `frame`.
		std::set<int16> release = inst->held;
		for (const Pending& item : inst->pending)
			if (item.kind == Pending::NoteOn && item.frame < frame)
				release.insert (item.pitch);
		inst->pending.erase (std::remove_if (inst->pending.begin (), inst->pending.end (),
		                                     [frame] (const Pending& item) { return item.kind != Pending::Param && item.frame >= frame; }),
		                     inst->pending.end ());
		for (int16 pitch : release)
		{
			Pending item {frame, Pending::NoteOff};
			item.pitch = pitch;
			inst->schedule (item);
		}
	}
	return true;
}

int serve ()
{
	ui::init ();
	PluginContextFactory::instance ().setPluginContext (&hostApplication);
	std::thread reader ([] {
		std::string line;
		while (std::getline (std::cin, line))
		{
			if (!line.empty () && line.back () == '\r')
				line.pop_back ();
			if (!handle (line))
				break;
		}
		// The app closed the pipe or asked to quit: release every plugin, then stop the main loop.
		std::vector<uint32> ids;
		{
			std::lock_guard<std::mutex> lock (instancesMutex);
			for (const auto& entry : instances)
				ids.push_back (entry.first);
		}
		for (uint32 id : ids)
			unload (id);
		ui::quit ();
	});
	emit ("{\"event\":\"ready\"}");
	ui::run ();
	reader.join ();
	PluginContextFactory::instance ().setPluginContext (nullptr);
	return 0;
}

} // namespace

int main (int argc, char* argv[])
{
#ifdef _WIN32
	_setmode (_fileno (stdin), _O_BINARY);
	_setmode (_fileno (stdout), _O_BINARY);
#endif
	claimStdout ();
	std::string mode = argc > 1 ? argv[1] : "";
	if (mode == "--scan")
	{
		PluginContextFactory::instance ().setPluginContext (&hostApplication);
		return scan ();
	}
	if (mode == "--serve")
		return serve ();
	std::fprintf (stderr, "usage: compas-vst-host --scan | --serve\n");
	return 2;
}
