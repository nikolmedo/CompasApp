// The helper's main thread: a platform event loop that VST3 needs for loading plugins and for their editors.
#pragma once

#include "pluginterfaces/gui/iplugview.h"
#include <functional>
#include <memory>
#include <string>

namespace ui {

/** Prepares the main thread. Call once, on the main thread, before anything is posted to it. */
void init ();
/** Runs posted work and editor windows until quit() is called. */
void run ();
/** Runs `work` on the main thread. Safe from any thread. */
void post (std::function<void ()> work);
void quit ();

/** A plugin's own editor in a native window of the helper. Lives on the main thread. */
class Editor
{
public:
	virtual ~Editor () = default;
	virtual void focus () = 0;
};

/**
 * Opens `view` in a new top-level window titled `title`. `onClosed` runs on the main thread when the user
 * closes the window; the editor is detached from the plugin before it runs. Returns null and sets `error`
 * when the view cannot be shown.
 */
std::unique_ptr<Editor> openEditor (Steinberg::IPlugView* view, const std::string& title, std::function<void ()> onClosed,
                                    std::string& error);

} // namespace ui
