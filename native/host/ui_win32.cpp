#include "ui.h"

#include <windows.h>
#include <deque>
#include <mutex>

using namespace Steinberg;

namespace ui {
namespace {

constexpr UINT WM_RUN_POSTED = WM_APP + 1;
constexpr wchar_t kWindowClass[] = L"CompasPluginEditor";

DWORD mainThread = 0;
std::mutex queueMutex;
std::deque<std::function<void ()>> queue;

std::wstring wide (const std::string& text)
{
	int size = MultiByteToWideChar (CP_UTF8, 0, text.data (), static_cast<int> (text.size ()), nullptr, 0);
	std::wstring out (size, L'\0');
	MultiByteToWideChar (CP_UTF8, 0, text.data (), static_cast<int> (text.size ()), out.data (), size);
	return out;
}

void runPosted ()
{
	for (;;)
	{
		std::function<void ()> work;
		{
			std::lock_guard<std::mutex> lock (queueMutex);
			if (queue.empty ())
				return;
			work = std::move (queue.front ());
			queue.pop_front ();
		}
		work ();
	}
}

class WinEditor : public Editor, public IPlugFrame
{
public:
	WinEditor (IPlugView* view, std::function<void ()> onClosed) : view (view), onClosed (std::move (onClosed)) {}
	~WinEditor () override { close (false); }

	bool open (const std::string& title, std::string& error)
	{
		if (view->isPlatformTypeSupported (kPlatformTypeHWND) != kResultTrue)
		{
			error = "editor does not support Windows";
			return false;
		}
		ViewRect rect {};
		view->getSize (&rect);
		DWORD style = WS_OVERLAPPEDWINDOW;
		if (view->canResize () != kResultTrue)
			style &= ~(WS_THICKFRAME | WS_MAXIMIZEBOX);
		RECT frame = outerRect (rect.getWidth (), rect.getHeight (), style);
		hwnd = CreateWindowExW (0, kWindowClass, wide (title).c_str (), style, CW_USEDEFAULT, CW_USEDEFAULT, frame.right - frame.left,
		                        frame.bottom - frame.top, nullptr, nullptr, GetModuleHandleW (nullptr), nullptr);
		if (!hwnd)
		{
			error = "could not create a window";
			return false;
		}
		SetWindowLongPtrW (hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR> (this));
		view->setFrame (this);
		if (view->attached (hwnd, kPlatformTypeHWND) != kResultTrue)
		{
			view->setFrame (nullptr);
			DestroyWindow (hwnd);
			hwnd = nullptr;
			error = "the editor refused the window";
			return false;
		}
		attached = true;
		ShowWindow (hwnd, SW_SHOW);
		focus ();
		return true;
	}

	void focus () override
	{
		if (!hwnd)
			return;
		if (IsIconic (hwnd))
			ShowWindow (hwnd, SW_RESTORE);
		// The helper is a background process, so Windows refuses SetForegroundWindow while the app's window has the
		// focus: the first editor of a session opened behind the app and a second click did nothing. Raising it
		// through the topmost band brings it above the app without taking the foreground.
		SetWindowPos (hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
		SetWindowPos (hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
		if (!SetForegroundWindow (hwnd))
		{
			FLASHWINFO flash { sizeof (FLASHWINFO), hwnd, FLASHW_TRAY | FLASHW_TIMERNOFG, 0, 0 };
			FlashWindowEx (&flash);
		}
	}

	/** Detaches the plugin's view and destroys the window; `notify` tells the host the user closed it. */
	void close (bool notify)
	{
		if (attached)
		{
			attached = false;
			view->removed ();
			view->setFrame (nullptr);
		}
		if (hwnd)
		{
			SetWindowLongPtrW (hwnd, GWLP_USERDATA, 0);
			DestroyWindow (hwnd);
			hwnd = nullptr;
		}
		if (notify && onClosed)
		{
			auto callback = std::move (onClosed);
			onClosed = nullptr;
			callback ();
		}
	}

	void onResized ()
	{
		if (!attached || resizing || view->canResize () != kResultTrue)
			return;
		RECT client;
		GetClientRect (hwnd, &client);
		ViewRect rect (0, 0, client.right, client.bottom);
		view->checkSizeConstraint (&rect);
		view->onSize (&rect);
	}

	// IPlugFrame: the plugin asks for a new size, for example when it opens a side panel.
	tresult PLUGIN_API resizeView (IPlugView* requester, ViewRect* newSize) override
	{
		if (!newSize || requester != view.get () || !hwnd)
			return kInvalidArgument;
		resizing = true;
		DWORD style = static_cast<DWORD> (GetWindowLongPtrW (hwnd, GWL_STYLE));
		RECT frame = outerRect (newSize->getWidth (), newSize->getHeight (), style);
		SetWindowPos (hwnd, nullptr, 0, 0, frame.right - frame.left, frame.bottom - frame.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
		resizing = false;
		view->onSize (newSize);
		return kResultTrue;
	}

	tresult PLUGIN_API queryInterface (const TUID iid, void** obj) override
	{
		if (FUnknownPrivate::iidEqual (iid, IPlugFrame::iid) || FUnknownPrivate::iidEqual (iid, FUnknown::iid))
		{
			*obj = static_cast<IPlugFrame*> (this);
			return kResultOk;
		}
		*obj = nullptr;
		return kNoInterface;
	}
	// The window owns itself; plugins must not delete it through the frame.
	uint32 PLUGIN_API addRef () override { return 1000; }
	uint32 PLUGIN_API release () override { return 1000; }

private:
	static RECT outerRect (int width, int height, DWORD style)
	{
		RECT frame {0, 0, width, height};
		AdjustWindowRectEx (&frame, style, FALSE, 0);
		return frame;
	}

	IPtr<IPlugView> view;
	std::function<void ()> onClosed;
	HWND hwnd = nullptr;
	bool attached = false;
	bool resizing = false;
};

LRESULT CALLBACK editorProc (HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam)
{
	auto* editor = reinterpret_cast<WinEditor*> (GetWindowLongPtrW (hwnd, GWLP_USERDATA));
	switch (message)
	{
		case WM_CLOSE:
			if (editor)
			{
				editor->close (true);
				return 0;
			}
			break;
		case WM_SIZE:
			if (editor)
				editor->onResized ();
			return 0;
		case WM_ERASEBKGND: return 1;
	}
	return DefWindowProcW (hwnd, message, wParam, lParam);
}

} // namespace

void init ()
{
	mainThread = GetCurrentThreadId ();
	MSG msg;
	// Creates this thread's message queue, so work posted from the reader thread is never lost.
	PeekMessageW (&msg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);
	OleInitialize (nullptr);
	WNDCLASSEXW wc {sizeof (wc)};
	wc.lpfnWndProc = editorProc;
	wc.hInstance = GetModuleHandleW (nullptr);
	wc.hCursor = LoadCursorW (nullptr, IDC_ARROW);
	wc.lpszClassName = kWindowClass;
	RegisterClassExW (&wc);
}

void run ()
{
	MSG msg;
	while (GetMessageW (&msg, nullptr, 0, 0) > 0)
	{
		if (msg.hwnd == nullptr && msg.message == WM_RUN_POSTED)
		{
			runPosted ();
			continue;
		}
		TranslateMessage (&msg);
		DispatchMessageW (&msg);
	}
	runPosted ();
	OleUninitialize ();
}

void post (std::function<void ()> work)
{
	{
		std::lock_guard<std::mutex> lock (queueMutex);
		queue.push_back (std::move (work));
	}
	PostThreadMessageW (mainThread, WM_RUN_POSTED, 0, 0);
}

void quit ()
{
	PostThreadMessageW (mainThread, WM_QUIT, 0, 0);
}

std::unique_ptr<Editor> openEditor (IPlugView* view, const std::string& title, std::function<void ()> onClosed, std::string& error)
{
	auto editor = std::make_unique<WinEditor> (view, std::move (onClosed));
	if (!editor->open (title, error))
		return nullptr;
	return editor;
}

} // namespace ui
