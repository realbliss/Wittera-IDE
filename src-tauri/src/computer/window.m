// Called only on Rust worker threads. ScreenCaptureKit renders a single selected
// window at one image pixel per logical point, including on Retina displays.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <unistd.h>

static NSString *const stale = @"Окно изменилось или закрыто. Обновите снимок.";
static NSString *const lost = @"Нужное окно не в фокусе или перекрыто. Откройте его и повторите шаг.";
static NSDictionary *error(NSString *reason) { return @{@"error":reason}; }
static NSDictionary *ok(id value) { return @{@"data":value}; }
static NSArray *visible(void) {
    return CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly |
        kCGWindowListExcludeDesktopElements, kCGNullWindowID)) ?: @[];
}
static NSDictionary *item(NSDictionary *w) {
    NSNumber *pid = w[(__bridge NSString *)kCGWindowOwnerPID];
    NSString *title = w[(__bridge NSString *)kCGWindowName];
    if (title.length == 0) title = w[(__bridge NSString *)kCGWindowOwnerName];
    if (pid.intValue == getpid() || !title.length || !pid ||
        [w[(__bridge NSString *)kCGWindowLayer] intValue] != 0 || !w[(__bridge NSString *)kCGWindowNumber]) return nil;
    return @{@"handle":w[(__bridge NSString *)kCGWindowNumber], @"title":title, @"pid":pid};
}
static CGRect bounds(NSDictionary *w) {
    CGRect r = CGRectZero;
    CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)w[(__bridge NSString *)kCGWindowBounds], &r);
    return r;
}
static NSDictionary *capture(NSDictionary *selected, NSUInteger width, NSUInteger height) {
    if (width * height > 16777216) return error(@"Уменьшите окно до 16 мегапикселей.");
    dispatch_semaphore_t finished = dispatch_semaphore_create(0);
    __block NSDictionary *result = error(@"macOS не вернула изображение этого окна.");
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES
      completionHandler:^(SCShareableContent *content, NSError *why) {
        for (SCWindow *win in content.windows) {
            if (win.windowID != [selected[@"handle"] unsignedIntValue] ||
                win.owningApplication.processID != [selected[@"pid"] intValue]) continue;
            SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:win];
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.width = width;
            config.height = height;
            config.showsCursor = NO;
            config.ignoreShadowsSingleWindow = YES;
            [SCScreenshotManager captureImageWithFilter:filter configuration:config
                completionHandler:^(CGImageRef image, NSError *failure) {
                if (image && CGImageGetWidth(image)==width && CGImageGetHeight(image)==height) {
                    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:image];
                    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                    if (png.length > 8*1024*1024) result=error(@"Снимок больше 8 МБ. Уменьшите окно.");
                    else if (png.length) {
                        NSString *url = [@"data:image/png;base64," stringByAppendingString:[png base64EncodedStringWithOptions:0]];
                        result = ok(@[@(width),@(height),url]);
                    }
                }
                dispatch_semaphore_signal(finished);
            }];
            return;
        }
        dispatch_semaphore_signal(finished);
    }];
    if (dispatch_semaphore_wait(finished,dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC)))
        return error(@"Окно не ответило. Повторите снимок.");
    return result;
}
static BOOL post(CGEventRef event,pid_t pid) {
    if (!event) return NO;
    CGEventPostToPid(pid,event);
    CFRelease(event);
    return YES;
}
static BOOL keyboard(NSDictionary *action,pid_t pid) {
    NSString *key = action[@"key"], *text=action[@"text"];
    NSDictionary *codes = @{@"Enter":@36,@"Tab":@48,@"Escape":@53,@"Space":@49,@"Backspace":@51,
        @"Delete":@117,@"Home":@115,@"End":@119,@"Left":@123,@"Right":@124,@"Up":@126,@"Down":@125,
        @"PageUp":@116,@"PageDown":@121,@"Cmd+A":@0,@"Cmd+F":@3,@"Cmd+S":@1,@"Cmd+Z":@6,@"Cmd+Shift+Z":@6};
    if (!text && !codes[key]) return NO;
    CGEventFlags flags = [key hasPrefix:@"Cmd+"] ? kCGEventFlagMaskCommand : 0;
    if ([key isEqual:@"Cmd+Shift+Z"]) flags |= kCGEventFlagMaskShift;
    NSUInteger offset=0;
    do {
        UniChar buffer[16];
        NSUInteger n=MIN((NSUInteger)16,text.length-offset);
        if (n && CFStringIsSurrogateHighCharacter([text characterAtIndex:offset+n-1])) n--;
        if (text && !n) return NO;
        if (n) [text getCharacters:buffer range:NSMakeRange(offset,n)];
        for (int down=1;down>=0;down--) {
            CGEventRef e=CGEventCreateKeyboardEvent(NULL,text?0:[codes[key] unsignedShortValue],down);
            if (!e) return NO;
            CGEventSetFlags(e,flags);
            if (text) CGEventKeyboardSetUnicodeString(e,n,buffer);
            if (!post(e,pid)) return NO;
        }
        offset+=n;
    } while (offset<text.length);
    return YES;
}
static BOOL pointer(NSDictionary *action,pid_t pid,CGPoint point) {
    NSString *kind=action[@"kind"];
    if ([kind isEqual:@"scroll"]) {
        CGEventRef e=CGEventCreateScrollWheelEvent(NULL,kCGScrollEventUnitLine,1,[action[@"steps"] intValue]);
        if (!e) return NO;
        CGEventSetLocation(e,point);
        return post(e,pid);
    }
    BOOL right=[kind isEqual:@"right_click"];
    int count=[kind isEqual:@"double_click"]?2:1;
    for (int i=1;i<=count;i++) {
        for(int down=1;down>=0;down--){
            CGEventType type=right?(down?kCGEventRightMouseDown:kCGEventRightMouseUp):
                                  (down?kCGEventLeftMouseDown:kCGEventLeftMouseUp);
            CGEventRef e=CGEventCreateMouseEvent(NULL,type,point,right?kCGMouseButtonRight:kCGMouseButtonLeft);
            if(!e) return NO;
            CGEventSetIntegerValueField(e,kCGMouseEventClickState,i);
            if(!post(e,pid))return NO;
        }
    }
    return YES;
}
static NSDictionary *handle(NSDictionary *input) {
    NSString *op=input[@"op"];
    if(!CGPreflightScreenCaptureAccess()){
        if ([op isEqual:@"list"]) CGRequestScreenCaptureAccess();
        return error(@"Разрешите Wittera запись экрана в системных настройках конфиденциальности macOS и перезапустите приложение.");
    }
    NSArray *windows=visible();
    if ([op isEqual:@"list"]) {
        NSMutableArray *out=[NSMutableArray array];
        for (NSDictionary *w in windows) {
            NSDictionary *row=item(w);
            if(row && bounds(w).size.width>=48 && bounds(w).size.height>=32) [out addObject:row];
        }
        return ok(out);
    }
    NSDictionary *selected=input[@"window"], *action=input[@"action"];
    pid_t pid=[selected[@"pid"] intValue];
    CGRect rect=CGRectZero;
    for (NSDictionary *w in windows) if ([item(w) isEqual:selected]) {rect=bounds(w);break;}
    if (CGRectIsEmpty(rect))return error(stale);
    NSUInteger width=(NSUInteger)rect.size.width,height=(NSUInteger)rect.size.height;
    if([op isEqual:@"capture"])return capture(selected,width,height);
    if(width!=[input[@"width"] unsignedIntegerValue]||height!=[input[@"height"] unsignedIntegerValue])return error(stale);
    if (!AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)@{(__bridge NSString *)kAXTrustedCheckOptionPrompt:@YES}))
        return error(@"Разрешите Wittera управление в разделе «Универсальный доступ» системных настроек и повторите шаг.");
    NSRunningApplication *app=[NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if ([op isEqual:@"activate"]) {
        __block BOOL activated=NO;
        dispatch_sync(dispatch_get_main_queue(),^{
            if (NSApp.isActive) activated=[app activateWithOptions:0];
        });
        return activated?ok(@YES):error(lost);
    }
    if(![op isEqual:@"apply"] || !app.isActive) return error(lost);
    BOOL mouse=action[@"x"]!=nil;
    CGPoint point=CGPointMake(rect.origin.x+[action[@"x"] doubleValue],rect.origin.y+[action[@"y"] doubleValue]);
    if(mouse&&!CGRectContainsPoint(rect,point)) return error(stale);
    // Verify both the foreground window and the topmost surface at the click.
    BOOL found=NO;
    for (NSDictionary *w in windows) {
        if([w[(__bridge NSString *)kCGWindowAlpha] doubleValue]<=0)continue;
        if(mouse?!CGRectContainsPoint(bounds(w),point):[w[(__bridge NSString *)kCGWindowLayer] intValue]!=0)continue;
        found=[item(w) isEqual:selected];
        break;
    }
    if(!found || !app.isActive) return error(lost);
    BOOL sent=mouse?pointer(action,pid,point):keyboard(action,pid);
    if(!sent)return error(@"macOS не приняла ввод. Проверьте результат.");
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,350*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        if(app.isActive)[NSApp activate];
    });
    return ok(@YES);
}
char *wittera_macos(const char *json) {
    @autoreleasepool {
        @try {
            NSData *bytes=[NSData dataWithBytes:json length:strlen(json)];
            NSDictionary *input=[NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL];
            NSData *result=[NSJSONSerialization dataWithJSONObject:handle(input) options:0 error:NULL];
            return result ? strdup([[[NSString alloc] initWithData:result encoding:NSUTF8StringEncoding] UTF8String]) : NULL;
        } @catch (NSException *exception) {
            return NULL;
        }
    }
}
