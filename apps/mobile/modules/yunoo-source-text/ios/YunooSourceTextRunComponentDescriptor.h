#pragma once

#include "YunooSourceTextRunShadowNode.h"

#include <react/renderer/componentregistry/ComponentDescriptorProviderRegistry.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>

namespace facebook::react {
using YunooSourceTextRunComponentDescriptor =
    ConcreteComponentDescriptor<YunooSourceTextRunShadowNode>;

void YunooSourceTextRunSpec_registerComponentDescriptorsFromCodegen(
    std::shared_ptr<const ComponentDescriptorProviderRegistry> registry);
} // namespace facebook::react
