#import "YunooSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "YunooSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/YunooSourceTextSpec/Props.h>
#import <react/renderer/components/YunooSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface YunooSourceTextRun () <RCTYunooSourceTextRunViewProtocol>

@end

@implementation YunooSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      YunooSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const YunooSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<YunooSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<YunooSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> YunooSourceTextRunCls(void) {
  return YunooSourceTextRun.class;
}

@end
