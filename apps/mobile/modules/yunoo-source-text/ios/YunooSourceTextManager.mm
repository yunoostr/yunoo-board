#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface YunooSourceTextManager : RCTViewManager
@end

@implementation YunooSourceTextManager

RCT_EXPORT_MODULE(YunooSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface YunooSourceTextRunManager : RCTViewManager
@end

@implementation YunooSourceTextRunManager

RCT_EXPORT_MODULE(YunooSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
