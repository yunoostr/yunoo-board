#pragma once

#include <react/renderer/components/YunooSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/YunooSourceTextSpec/Props.h>
#include <react/renderer/components/YunooSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char YunooSourceTextRunComponentName[];

using YunooSourceTextRunShadowNode =
    ConcreteViewShadowNode<YunooSourceTextRunComponentName, YunooSourceTextRunProps,
                           YunooSourceTextRunEventEmitter, YunooSourceTextRunState>;
} // namespace facebook::react
