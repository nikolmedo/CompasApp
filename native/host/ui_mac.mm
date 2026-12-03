// macOS main thread for the helper. Built in CI, not yet run against a plugin on a Mac.
#include "ui.h"

#import <Cocoa/Cocoa.h>

using namespace Steinberg;

@interface CompasEditorDelegate : NSObject <NSWindowDelegate>
@property (nonatomic, copy) void (^onClose) (void);
@end

@implementation CompasEditorDelegate
- (BOOL)windowShouldClose:(NSWindow*)sender
{
	if (self.onClose)
		self.onClose ();
	return NO;
}
@end

namespace ui {
namespace {

class MacEditor : public Editor, public IPlugFrame
{
public:
	MacEditor (IPlugView* view, std::function<void ()> onClosed) : view (view), onClosed (std::move (onClosed)) {}
	~MacEditor () override { close (false); }

	bool open (const std::string& title, std::string& error)
	{
		if (view->isPlatformTypeSupported (kPlatformTypeNSView) != kResultTrue)
		{
			error = "editor does not support macOS";
			return false;
		}
		ViewRect rect {};
		view->getSize (&rect);
		NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable;
		if (view->canResize () == kResultTrue)
			style |= NSWindowStyleMaskResizable;
		window = [[NSWindow alloc] initWithContentRect:NSMakeRect (0, 0, rect.getWidth (), rect.getHeight ())
		                                     styleMask:style
		                                       backing:NSBackingStoreBuffered
		                                         defer:NO];
		window.releasedWhenClosed = NO;
		window.title = [NSString stringWithUTF8String:title.c_str ()];
		delegate = [CompasEditorDelegate new];
		MacEditor* editor = this;
		delegate.onClose = ^{ editor->close (true); };
		window.delegate = delegate;
		view->setFrame (this);
		if (view->attached ((__bridge void*)window.contentView, kPlatformTypeNSView) != kResultTrue)
		{
			view->setFrame (nullptr);
			[window close];
			window = nil;
			error = "the editor refused the window";
			return false;
		}
		attached = true;
		[window center];
		focus ();
		return true;
	}

	void focus () override
	{
		[NSApp activateIgnoringOtherApps:YES];
		[window makeKeyAndOrderFront:nil];
	}

	void close (bool notify)
	{
		if (attached)
		{
			attached = false;
			view->removed ();
			view->setFrame (nullptr);
		}
		if (window)
		{
			window.delegate = nil;
			[window close];
			window = nil;
		}
		if (notify && onClosed)
		{
			auto callback = std::move (onClosed);
			onClosed = nullptr;
			callback ();
		}
	}

	tresult PLUGIN_API resizeView (IPlugView* requester, ViewRect* newSize) override
	{
		if (!newSize || requester != view.get () || !window)
			return kInvalidArgument;
		[window setContentSize:NSMakeSize (newSize->getWidth (), newSize->getHeight ())];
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
	uint32 PLUGIN_API addRef () override { return 1000; }
	uint32 PLUGIN_API release () override { return 1000; }

private:
	IPtr<IPlugView> view;
	std::function<void ()> onClosed;
	NSWindow* window = nil;
	CompasEditorDelegate* delegate = nil;
	bool attached = false;
};

} // namespace

void init ()
{
	[NSApplication sharedApplication];
	[NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
}

void run ()
{
	[NSApp run];
}

void post (std::function<void ()> work)
{
	auto shared = std::make_shared<std::function<void ()>> (std::move (work));
	dispatch_async (dispatch_get_main_queue (), ^{ (*shared) (); });
}

void quit ()
{
	dispatch_async (dispatch_get_main_queue (), ^{
		[NSApp stop:nil];
		// stop: takes effect after the next event, so send one.
		NSEvent* wake = [NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint modifierFlags:0 timestamp:0
		                                windowNumber:0 context:nil subtype:0 data1:0 data2:0];
		[NSApp postEvent:wake atStart:YES];
	});
}

std::unique_ptr<Editor> openEditor (IPlugView* view, const std::string& title, std::function<void ()> onClosed, std::string& error)
{
	auto editor = std::make_unique<MacEditor> (view, std::move (onClosed));
	if (!editor->open (title, error))
		return nullptr;
	return editor;
}

} // namespace ui
