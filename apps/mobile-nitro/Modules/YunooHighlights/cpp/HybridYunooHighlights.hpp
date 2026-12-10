#pragma once

#include <YunooHighlights/HybridYunooHighlightsSpec.hpp>

namespace margelo::nitro::app::yunoohighlights {

class HybridYunooHighlights : public HybridYunooHighlightsSpec {
public:
  HybridYunooHighlights() = default;

  std::optional<ArrayBuffer> tokenize(const std::string& source, double language) override;
};

} // namespace margelo::nitro::app::yunoohighlights
