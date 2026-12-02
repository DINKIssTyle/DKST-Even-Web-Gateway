#import <Cocoa/Cocoa.h>

extern void DKSTWebGWShowMainWindow(void);
extern void DKSTWebGWToggleServer(void);
extern void DKSTWebGWQuit(void);

@interface DKSTWebGWStatusController : NSObject
@property(nonatomic, strong) NSStatusItem *statusItem;
@property(nonatomic, strong) NSMenuItem *serverStatusItem;
@property(nonatomic, strong) NSMenuItem *serverToggleItem;
@property(nonatomic, strong) NSMenuItem *showItem;
@property(nonatomic, strong) NSMenuItem *quitItem;
@end

@implementation DKSTWebGWStatusController

- (instancetype)initWithIconData:(NSData *)iconData {
    self = [super init];
    if (self == nil) {
        return nil;
    }

    self.statusItem = [[NSStatusBar systemStatusBar]
        statusItemWithLength:NSVariableStatusItemLength];
    self.statusItem.button.toolTip = @"DKST Even Web Gateway";
    self.statusItem.button.accessibilityLabel = @"DKST Even Web Gateway";

    if (iconData.length > 0) {
        NSImage *image = [[NSImage alloc] initWithData:iconData];
        if (image != nil) {
            image.size = NSMakeSize(18.0, 18.0);
            image.template = YES;
            self.statusItem.button.image = image;
            self.statusItem.button.imagePosition = NSImageOnly;
        }
    }
    if (self.statusItem.button.image == nil) {
        self.statusItem.button.title = @"GW";
    }

    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"DKST Even Web Gateway"];
    menu.autoenablesItems = NO;

    self.serverStatusItem = [[NSMenuItem alloc]
        initWithTitle:@"Server: Stopped" action:nil keyEquivalent:@""];
    self.serverStatusItem.enabled = NO;
    [menu addItem:self.serverStatusItem];

    self.serverToggleItem = [[NSMenuItem alloc]
        initWithTitle:@"Start Server"
               action:@selector(toggleServer:)
        keyEquivalent:@""];
    self.serverToggleItem.target = self;
    [menu addItem:self.serverToggleItem];

    [menu addItem:[NSMenuItem separatorItem]];

    self.showItem = [[NSMenuItem alloc]
        initWithTitle:@"Open Main Window"
               action:@selector(showMainWindow:)
        keyEquivalent:@""];
    self.showItem.target = self;
    [menu addItem:self.showItem];

    [menu addItem:[NSMenuItem separatorItem]];

    self.quitItem = [[NSMenuItem alloc]
        initWithTitle:@"Quit DKST Even Web Gateway"
               action:@selector(quit:)
        keyEquivalent:@""];
    self.quitItem.target = self;
    [menu addItem:self.quitItem];

    self.statusItem.menu = menu;
    return self;
}

- (void)setStatusTitle:(NSString *)statusTitle
           toggleTitle:(NSString *)toggleTitle
             showTitle:(NSString *)showTitle
             quitTitle:(NSString *)quitTitle {
    self.serverStatusItem.title = statusTitle;
    self.serverToggleItem.title = toggleTitle;
    self.showItem.title = showTitle;
    self.quitItem.title = quitTitle;
}

- (void)showMainWindow:(id)sender {
    (void)sender;
    DKSTWebGWShowMainWindow();
}

- (void)toggleServer:(id)sender {
    (void)sender;
    DKSTWebGWToggleServer();
}

- (void)quit:(id)sender {
    (void)sender;
    DKSTWebGWQuit();
}

@end

static DKSTWebGWStatusController *DKSTWebGWController = nil;
static NSString *DKSTWebGWPendingStatus = @"Server: Stopped";
static NSString *DKSTWebGWPendingToggle = @"Start Server";
static NSString *DKSTWebGWPendingShow = @"Open Main Window";
static NSString *DKSTWebGWPendingQuit = @"Quit DKST Even Web Gateway";

static void DKSTWebGWOnMainThread(dispatch_block_t block, BOOL wait) {
    if ([NSThread isMainThread]) {
        block();
        return;
    }
    if (wait) {
        dispatch_sync(dispatch_get_main_queue(), block);
    } else {
        dispatch_async(dispatch_get_main_queue(), block);
    }
}

void DKSTWebGWInitStatusItem(const unsigned char *iconBytes, int iconLength) {
    NSData *iconData = nil;
    if (iconBytes != NULL && iconLength > 0) {
        iconData = [NSData dataWithBytes:iconBytes length:(NSUInteger)iconLength];
    }

    DKSTWebGWOnMainThread(^{
        if (DKSTWebGWController == nil) {
            DKSTWebGWController = [[DKSTWebGWStatusController alloc]
                initWithIconData:iconData];
        }
        [DKSTWebGWController setStatusTitle:DKSTWebGWPendingStatus
                                toggleTitle:DKSTWebGWPendingToggle
                                  showTitle:DKSTWebGWPendingShow
                                  quitTitle:DKSTWebGWPendingQuit];
    }, YES);
}

void DKSTWebGWUpdateStatusItem(const char *statusTitle, const char *toggleTitle,
                               const char *showTitle, const char *quitTitle) {
    NSString *status = [NSString stringWithUTF8String:statusTitle];
    NSString *toggle = [NSString stringWithUTF8String:toggleTitle];
    NSString *show = [NSString stringWithUTF8String:showTitle];
    NSString *quit = [NSString stringWithUTF8String:quitTitle];
    DKSTWebGWOnMainThread(^{
        DKSTWebGWPendingStatus = status;
        DKSTWebGWPendingToggle = toggle;
        DKSTWebGWPendingShow = show;
        DKSTWebGWPendingQuit = quit;
        [DKSTWebGWController setStatusTitle:DKSTWebGWPendingStatus
                                toggleTitle:DKSTWebGWPendingToggle
                                  showTitle:DKSTWebGWPendingShow
                                  quitTitle:DKSTWebGWPendingQuit];
    }, NO);
}

void DKSTWebGWRemoveStatusItem(void) {
    DKSTWebGWOnMainThread(^{
        if (DKSTWebGWController != nil) {
            [[NSStatusBar systemStatusBar]
                removeStatusItem:DKSTWebGWController.statusItem];
            DKSTWebGWController = nil;
        }
    }, NO);
}

void DKSTWebGWActivateApp(void) {
    DKSTWebGWOnMainThread(^{
        [NSApp activateIgnoringOtherApps:YES];
    }, NO);
}

void DKSTWebGWSetDockIconVisible(int visible) {
    DKSTWebGWOnMainThread(^{
        NSApplicationActivationPolicy policy = visible != 0
            ? NSApplicationActivationPolicyRegular
            : NSApplicationActivationPolicyAccessory;
        [NSApp setActivationPolicy:policy];
        if (visible != 0) {
            [NSApp activateIgnoringOtherApps:YES];
        }
    }, YES);
}
