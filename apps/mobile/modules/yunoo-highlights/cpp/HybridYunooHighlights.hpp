#pragma once

#include "HybridYunooHighlightsSpec.hpp"

namespace margelo::nitro::yunoohighlights {

class HybridYunooHighlights : public HybridYunooHighlightsSpec {
public:
  HybridYunooHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::yunoohighlights
