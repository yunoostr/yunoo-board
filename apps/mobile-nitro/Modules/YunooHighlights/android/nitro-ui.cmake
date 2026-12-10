set(YUNOOH_LEXER "${CMAKE_CURRENT_LIST_DIR}/../lexer")

add_library(YunooHighlightsLexer STATIC
  "${YUNOOH_LEXER}/yunoo_highlights.c"
  "${YUNOOH_LEXER}/Vendor/highlights/highlights.c"
  "${YUNOOH_LEXER}/Vendor/wasm2c/wasm-rt-impl.c"
  "${YUNOOH_LEXER}/Vendor/wasm2c/wasm-rt-mem-impl.c"
)

set_target_properties(YunooHighlightsLexer PROPERTIES
  C_STANDARD 99
  C_EXTENSIONS ON
)

target_include_directories(YunooHighlightsLexer
  PUBLIC "${YUNOOH_LEXER}/include"
  PRIVATE
    "${YUNOOH_LEXER}"
    "${YUNOOH_LEXER}/Vendor"
    "${YUNOOH_LEXER}/Vendor/highlights"
    "${YUNOOH_LEXER}/Vendor/wasm2c"
)

# Plain malloc memory with explicit bounds checks: no guard-page signal handlers competing with ART.
target_compile_definitions(YunooHighlightsLexer PRIVATE
  WASM_RT_USE_MMAP=0
  WASM_RT_MEMCHECK_BOUNDS_CHECK=1
  WASM_RT_SKIP_SIGNAL_RECOVERY=1
)

# Generated lexers are several times slower unoptimized, so Debug builds use -O2 too.
target_compile_options(YunooHighlightsLexer PRIVATE -O2)

target_link_libraries(YunooHighlights YunooHighlightsLexer)
