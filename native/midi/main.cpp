// compas-midi-host: the separate process that owns the MIDI ports on Windows.
//
// Chromium's Web MIDI on Windows with Windows MIDI Services freezes the page that holds a MIDI session when a device
// is unplugged (see odd/tasks/midi-helper.md). WinMM in a process of its own survives it, and a process that hangs
// anyway can be killed and started again by the app, which a renderer cannot.
//
//   compas-midi-host [--parent <pid>]
//
// Commands, one per line on stdin:
//   connect                          open every input and output, and keep them open across unplugs and replugs
//   release                          close every port so another program can take them (connect takes them back)
//   send <port> <delayMs> <hex>      send bytes to an output after delayMs (0..2000); SysEx when they start with F0
//   ping <n>                         answered with pong once every earlier WinMM call has returned
//   quit
// Replies are JSON lines on stdout:
//   {"type":"ready"}
//   {"type":"ports","inputs":[{"id","name","open"}],"outputs":[...]}   after every change
//   {"type":"midi","port":"<id>","data":"<hex>"}
//   {"type":"pong","n":<n>}
//
// Every WinMM call that opens, closes, lists or sends runs on one worker thread, so `ping` answers only while WinMM
// does. Input arrives through a callback that only posts it to the input thread (a WinMM callback may call almost
// nothing), and that thread hands SysEx buffers back to the driver. With --parent the helper ends when the app's
// process does, so no helper outlives a crashed or killed app.

#include <windows.h>
#include <mmsystem.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <queue>
#include <string>
#include <thread>
#include <vector>

namespace {

using Clock = std::chrono::steady_clock;

constexpr UINT MSG_DATA = WM_APP + 1;
constexpr UINT MSG_LONG = WM_APP + 2;
constexpr UINT MSG_CLOSED = WM_APP + 3;
constexpr UINT MSG_FREE = WM_APP + 4;
constexpr int SYSEX_BUFFERS = 8;
constexpr DWORD SYSEX_BUFFER_SIZE = 4096;
constexpr int MAX_DELAY_MS = 2000;
constexpr size_t MAX_SEND_BYTES = 4096;
constexpr auto POLL_EVERY = std::chrono::milliseconds (500);
constexpr auto RETRY_EVERY = std::chrono::milliseconds (2000);

std::mutex outMutex;

void emit (const std::string& line)
{
	std::lock_guard<std::mutex> lock (outMutex);
	std::fwrite (line.data (), 1, line.size (), stdout);
	std::fputc ('\n', stdout);
	std::fflush (stdout);
}

std::string utf8 (const wchar_t* text)
{
	int size = WideCharToMultiByte (CP_UTF8, 0, text, -1, nullptr, 0, nullptr, nullptr);
	if (size <= 1)
		return {};
	std::string out (size - 1, '\0');
	WideCharToMultiByte (CP_UTF8, 0, text, -1, out.data (), size, nullptr, nullptr);
	return out;
}

std::string quoted (const std::string& text)
{
	std::string out = "\"";
	for (unsigned char c : text)
	{
		if (c == '"' || c == '\\') { out += '\\'; out += (char) c; }
		else if (c < 0x20) { char buf[8]; std::snprintf (buf, sizeof buf, "\\u%04x", c); out += buf; }
		else out += (char) c;
	}
	return out + "\"";
}

std::string hex (const unsigned char* data, size_t size)
{
	static const char digits[] = "0123456789abcdef";
	std::string out;
	out.reserve (size * 2);
	for (size_t i = 0; i < size; ++i) { out += digits[data[i] >> 4]; out += digits[data[i] & 15]; }
	return out;
}

bool unhex (const std::string& text, std::vector<unsigned char>& out)
{
	if (text.empty () || text.size () % 2 || text.size () / 2 > MAX_SEND_BYTES)
		return false;
	auto nibble = [] (char c) -> int {
		if (c >= '0' && c <= '9') return c - '0';
		if (c >= 'a' && c <= 'f') return c - 'a' + 10;
		if (c >= 'A' && c <= 'F') return c - 'A' + 10;
		return -1;
	};
	for (size_t i = 0; i < text.size (); i += 2)
	{
		int hi = nibble (text[i]), lo = nibble (text[i + 1]);
		if (hi < 0 || lo < 0) return false;
		out.push_back ((unsigned char) (hi * 16 + lo));
	}
	return true;
}

// ---------- input ----------

struct Input
{
	std::string id;
	HMIDIIN handle = nullptr;
	std::atomic<bool> closing {false};
	std::atomic<bool> gone {false}; // its device went away: the handle is dead even if a replug brings the name back
	MIDIHDR headers[SYSEX_BUFFERS] {};
	std::vector<char> memory = std::vector<char> (SYSEX_BUFFERS * SYSEX_BUFFER_SIZE);
	std::vector<unsigned char> sysex; // a SysEx message longer than one buffer arrives in pieces
};

DWORD inputThreadId = 0;
std::function<void ()> onDeviceGone;

void CALLBACK onInput (HMIDIIN, UINT msg, DWORD_PTR instance, DWORD_PTR p1, DWORD_PTR)
{
	if (msg == MIM_DATA) PostThreadMessageW (inputThreadId, MSG_DATA, (WPARAM) instance, (LPARAM) p1);
	else if (msg == MIM_LONGDATA) PostThreadMessageW (inputThreadId, MSG_LONG, (WPARAM) instance, (LPARAM) p1);
	else if (msg == MIM_CLOSE) PostThreadMessageW (inputThreadId, MSG_CLOSED, (WPARAM) instance, 0);
}

/** Bytes in a short message, by its status byte. */
int shortLength (unsigned char status)
{
	if (status >= 0xF8) return 1;
	switch (status & 0xF0)
	{
		case 0xC0: case 0xD0: return 2;
		case 0xF0: return status == 0xF1 || status == 0xF3 ? 2 : status == 0xF2 ? 3 : 1;
		default: return 3;
	}
}

void inputThread (HANDLE started)
{
	MSG msg;
	PeekMessageW (&msg, nullptr, WM_USER, WM_USER, PM_NOREMOVE); // creates this thread's queue before anyone posts
	SetEvent (started);
	while (GetMessageW (&msg, nullptr, 0, 0) > 0)
	{
		auto* input = reinterpret_cast<Input*> (msg.wParam);
		if (msg.message == MSG_DATA)
		{
			if (input->closing) continue;
			auto packed = (DWORD) msg.lParam;
			unsigned char bytes[3] = {(unsigned char) packed, (unsigned char) (packed >> 8), (unsigned char) (packed >> 16)};
			emit ("{\"type\":\"midi\",\"port\":" + quoted (input->id) + ",\"data\":\"" + hex (bytes, shortLength (bytes[0])) + "\"}");
		}
		else if (msg.message == MSG_LONG)
		{
			auto* header = reinterpret_cast<MIDIHDR*> (msg.lParam);
			if (input->closing) continue;
			auto* data = reinterpret_cast<unsigned char*> (header->lpData);
			input->sysex.insert (input->sysex.end (), data, data + header->dwBytesRecorded);
			if (!input->sysex.empty () && input->sysex.back () == 0xF7)
			{
				emit ("{\"type\":\"midi\",\"port\":" + quoted (input->id) + ",\"data\":\"" + hex (input->sysex.data (), input->sysex.size ()) + "\"}");
				input->sysex.clear ();
			}
			else if (input->sysex.size () > 65536)
				input->sysex.clear ();
			header->dwBytesRecorded = 0;
			midiInAddBuffer (input->handle, header, sizeof (MIDIHDR));
		}
		else if (msg.message == MSG_CLOSED)
		{
			if (input->closing) continue;
			input->gone = true;
			if (onDeviceGone) onDeviceGone ();
		}
		else if (msg.message == MSG_FREE)
			delete input; // every message about it was posted before this one
	}
}

// ---------- ports ----------

struct Output
{
	std::string id;
	HMIDIOUT handle = nullptr;
	bool failed = false; // a send failed: the device is likely gone, so the handle is opened again
};

struct PortList
{
	std::vector<std::pair<UINT, std::string>> inputs, outputs; // device index and name
	bool operator== (const PortList& other) const { return inputs == other.inputs && outputs == other.outputs; }
};

PortList listPorts ()
{
	PortList list;
	for (UINT i = 0, n = midiInGetNumDevs (); i < n; ++i)
	{
		MIDIINCAPSW caps {};
		if (midiInGetDevCapsW (i, &caps, sizeof caps) == MMSYSERR_NOERROR) list.inputs.emplace_back (i, utf8 (caps.szPname));
	}
	for (UINT i = 0, n = midiOutGetNumDevs (); i < n; ++i)
	{
		MIDIOUTCAPSW caps {};
		if (midiOutGetDevCapsW (i, &caps, sizeof caps) == MMSYSERR_NOERROR) list.outputs.emplace_back (i, utf8 (caps.szPname));
	}
	return list;
}

/** Ids that stay the same across a replug, although WinMM's device indexes shift: the name and its occurrence. */
std::vector<std::string> idsFor (const std::vector<std::pair<UINT, std::string>>& ports, const char* prefix)
{
	std::map<std::string, int> seen;
	std::vector<std::string> ids;
	for (auto& port : ports) ids.push_back (std::string (prefix) + port.second + "#" + std::to_string (seen[port.second]++));
	return ids;
}

struct Send
{
	Clock::time_point due;
	uint64_t order;
	std::string port;
	std::vector<unsigned char> data;
	bool operator> (const Send& other) const { return due != other.due ? due > other.due : order > other.order; }
};

class Worker
{
public:
	void post (std::function<void ()> job)
	{
		{
			std::lock_guard<std::mutex> lock (mutex);
			jobs.push_back (std::move (job));
		}
		wake.notify_one ();
	}

	void schedule (Send send)
	{
		{
			std::lock_guard<std::mutex> lock (mutex);
			send.order = nextOrder++;
			sends.push (std::move (send));
		}
		wake.notify_one ();
	}

	void run ()
	{
		for (;;)
		{
			std::function<void ()> job;
			std::vector<Send> due;
			{
				std::unique_lock<std::mutex> lock (mutex);
				auto until = Clock::now () + POLL_EVERY;
				if (!sends.empty () && sends.top ().due < until) until = sends.top ().due;
				wake.wait_until (lock, until, [&] { return !jobs.empty () || (!sends.empty () && sends.top ().due <= Clock::now ()); });
				if (!jobs.empty ()) { job = std::move (jobs.front ()); jobs.pop_front (); }
				while (!sends.empty () && sends.top ().due <= Clock::now ()) { due.push_back (sends.top ()); sends.pop (); }
			}
			if (job) job ();
			for (auto& send : due) deliver (send);
			if (connected && Clock::now () >= nextPoll) poll ();
		}
	}

	void connect ()
	{
		connected = true;
		reported.clear (); // a page that connects always gets the list, even an unchanged one
		reopen (listPorts ());
	}

	void release ()
	{
		connected = false;
		closeAll ();
		std::lock_guard<std::mutex> lock (mutex);
		sends = {};
		report ();
	}

	/** A port's device went away: look again now instead of at the next poll. */
	void recheck () { nextPoll = Clock::now (); }

private:
	void poll ()
	{
		nextPoll = Clock::now () + POLL_EVERY;
		PortList now = listPorts ();
		bool missing = false, dead = false;
		for (auto& input : inputs) { missing |= input.second == nullptr; dead |= input.second && input.second->gone; }
		for (auto& output : outputs) { missing |= output.second.handle == nullptr; dead |= output.second.failed; }
		if (!(now == ports) || dead) reopen (now);
		else if (missing && Clock::now () >= nextRetry) reopen (now); // a port another program held may be free now
	}

	/**
	 * Brings the open ports in line with `list`, touching only what changed: a port still listed keeps its handle
	 * (WinMM handles stay valid while their device does, though the indexes shift), a port gone is closed, a new or
	 * unopened one is opened. Closing the ports that work, to retry one another program holds, would drop their
	 * note-offs and reset the outputs every few seconds.
	 */
	void reopen (const PortList& list)
	{
		ports = list;
		nextRetry = Clock::now () + RETRY_EVERY;
		auto inIds = idsFor (list.inputs, "in:");
		auto outIds = idsFor (list.outputs, "out:");
		std::vector<std::pair<std::string, Input*>> nextInputs;
		std::vector<std::pair<std::string, Output>> nextOutputs;
		for (size_t i = 0; i < list.inputs.size (); ++i)
		{
			Input* input = nullptr;
			for (size_t k = 0; k < inputIds.size (); ++k)
				if (inputIds[k] == inIds[i] && inputs[k].second && !inputs[k].second->gone) std::swap (input, inputs[k].second);
			if (!input)
			{
				auto* made = new Input;
				made->id = inIds[i];
				if (openInput (list.inputs[i].first, made)) input = made;
				else PostThreadMessageW (inputThreadId, MSG_FREE, (WPARAM) made, 0);
			}
			nextInputs.emplace_back (list.inputs[i].second, input);
		}
		for (size_t i = 0; i < list.outputs.size (); ++i)
		{
			Output output {outIds[i]};
			for (auto& [name, old] : outputs)
				if (old.id == outIds[i] && !old.failed) std::swap (output.handle, old.handle);
			if (!output.handle)
			{
				if (midiOutOpen (&output.handle, list.outputs[i].first, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR) output.handle = nullptr;
			}
			nextOutputs.emplace_back (list.outputs[i].second, output);
		}
		closeAll (); // only what was not carried over is still in these lists
		inputs = std::move (nextInputs);
		inputIds = inIds;
		outputs = std::move (nextOutputs);
		ports = list;
		report ();
	}

	bool openInput (UINT index, Input* input)
	{
		if (midiInOpen (&input->handle, index, (DWORD_PTR) onInput, (DWORD_PTR) input, CALLBACK_FUNCTION) != MMSYSERR_NOERROR)
			return false;
		for (int b = 0; b < SYSEX_BUFFERS; ++b)
		{
			auto& header = input->headers[b];
			header.lpData = input->memory.data () + b * SYSEX_BUFFER_SIZE;
			header.dwBufferLength = SYSEX_BUFFER_SIZE;
			midiInPrepareHeader (input->handle, &header, sizeof header);
			midiInAddBuffer (input->handle, &header, sizeof header);
		}
		midiInStart (input->handle);
		return true;
	}

	void closeAll ()
	{
		for (auto& [name, input] : inputs)
		{
			if (!input) continue;
			input->closing = true;
			midiInStop (input->handle);
			midiInReset (input->handle); // hands every buffer back, marked done
			for (auto& header : input->headers) midiInUnprepareHeader (input->handle, &header, sizeof header);
			midiInClose (input->handle);
			PostThreadMessageW (inputThreadId, MSG_FREE, (WPARAM) input, 0);
		}
		for (auto& [name, output] : outputs)
		{
			if (!output.handle) continue;
			midiOutReset (output.handle);
			midiOutClose (output.handle);
		}
		inputs.clear ();
		inputIds.clear ();
		outputs.clear ();
		ports = {};
	}

	void report ()
	{
		std::string line = "{\"type\":\"ports\",\"inputs\":[";
		for (size_t i = 0; i < inputs.size (); ++i)
			line += (i ? "," : "") + std::string ("{\"id\":") + quoted (inputIds[i]) + ",\"name\":" + quoted (inputs[i].first) +
			        ",\"open\":" + (inputs[i].second ? "true" : "false") + "}";
		line += "],\"outputs\":[";
		for (size_t i = 0; i < outputs.size (); ++i)
			line += (i ? "," : "") + std::string ("{\"id\":") + quoted (outputs[i].second.id) + ",\"name\":" + quoted (outputs[i].first) +
			        ",\"open\":" + (outputs[i].second.handle ? "true" : "false") + "}";
		line += "]}";
		if (line == reported) return; // a retry that opened nothing new says nothing
		reported = line;
		emit (line);
	}

	void deliver (const Send& send)
	{
		Output* target = nullptr;
		for (auto& [name, output] : outputs)
			if (output.id == send.port && output.handle) target = &output;
		if (!target || send.data.empty ()) return;
		HMIDIOUT handle = target->handle;
		auto failed = [&] { target->failed = true; recheck (); };
		if (send.data[0] == 0xF0)
		{
			MIDIHDR header {};
			header.lpData = (LPSTR) send.data.data ();
			header.dwBufferLength = header.dwBytesRecorded = (DWORD) send.data.size ();
			if (midiOutPrepareHeader (handle, &header, sizeof header) != MMSYSERR_NOERROR) return failed ();
			if (midiOutLongMsg (handle, &header, sizeof header) != MMSYSERR_NOERROR) failed ();
			else
				for (int waited = 0; !(header.dwFlags & MHDR_DONE) && waited < 1000; ++waited) Sleep (1);
			midiOutUnprepareHeader (handle, &header, sizeof header);
			return;
		}
		DWORD packed = 0;
		for (size_t i = 0; i < send.data.size () && i < 3; ++i) packed |= DWORD (send.data[i]) << (8 * i);
		if (midiOutShortMsg (handle, packed) != MMSYSERR_NOERROR) failed ();
	}

	std::mutex mutex;
	std::condition_variable wake;
	std::deque<std::function<void ()>> jobs;
	std::priority_queue<Send, std::vector<Send>, std::greater<Send>> sends;
	uint64_t nextOrder = 0;
	bool connected = false;
	PortList ports;
	std::vector<std::pair<std::string, Input*>> inputs;
	std::vector<std::string> inputIds;
	std::vector<std::pair<std::string, Output>> outputs;
	Clock::time_point nextPoll {}, nextRetry {};
	std::string reported;
};

[[noreturn]] void leave ()
{
	std::fflush (stdout);
	// Exits without unloading drivers or waiting on threads, which is where a stuck MIDI driver would hold us.
	TerminateProcess (GetCurrentProcess (), 0);
	ExitProcess (0);
}

} // namespace

int main (int argc, char** argv)
{
	for (int i = 1; i + 1 < argc; ++i)
	{
		if (std::string (argv[i]) != "--parent") continue;
		HANDLE parent = OpenProcess (SYNCHRONIZE, FALSE, (DWORD) std::strtoul (argv[i + 1], nullptr, 10));
		if (parent)
			std::thread ([parent] {
				WaitForSingleObject (parent, INFINITE);
				leave ();
			}).detach ();
	}

	HANDLE started = CreateEventW (nullptr, TRUE, FALSE, nullptr);
	std::thread reader (inputThread, started);
	inputThreadId = GetThreadId (reader.native_handle ());
	WaitForSingleObject (started, INFINITE);
	reader.detach ();

	static Worker worker;
	onDeviceGone = [] { worker.post ([] { worker.recheck (); }); };
	std::thread (&Worker::run, &worker).detach ();
	emit ("{\"type\":\"ready\"}");

	std::string line;
	static char buffer[MAX_SEND_BYTES * 2 + 1024];
	while (std::fgets (buffer, sizeof buffer, stdin))
	{
		line = buffer;
		while (!line.empty () && (line.back () == '\n' || line.back () == '\r')) line.pop_back ();
		long long n = 0;
		if (line == "connect") worker.post ([] { worker.connect (); });
		else if (line == "release") worker.post ([] { worker.release (); });
		else if (line == "quit") break;
		else if (std::sscanf (line.c_str (), "ping %lld", &n) == 1)
			worker.post ([n] { emit ("{\"type\":\"pong\",\"n\":" + std::to_string (n) + "}"); });
		else if (line.rfind ("send ", 0) == 0)
		{
			// The port id may contain spaces: it runs up to the last two fields.
			auto last = line.rfind (' ');
			auto middle = last == std::string::npos ? std::string::npos : line.rfind (' ', last - 1);
			if (middle == std::string::npos || middle <= 5) continue;
			std::string id = line.substr (5, middle - 5);
			int delay = std::atoi (line.substr (middle + 1, last - middle - 1).c_str ());
			std::vector<unsigned char> bytes;
			if (delay < 0 || delay > MAX_DELAY_MS || !unhex (line.substr (last + 1), bytes)) continue;
			worker.schedule ({Clock::now () + std::chrono::milliseconds (delay), 0, id, std::move (bytes)});
		}
	}
	// stdin closed or quit: give the ports back, but never wait long on a driver.
	HANDLE done = CreateEventW (nullptr, TRUE, FALSE, nullptr);
	worker.post ([done] { worker.release (); SetEvent (done); });
	WaitForSingleObject (done, 1000);
	leave ();
}
