set(YUNOO_REPO_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../../../..")
set(YUNOO_GHOSTTY_JNILIBS "${YUNOO_REPO_ROOT}/apps/mobile/modules/yunoo-terminal/android/src/main/jniLibs")

add_library(yunoo-ghostty-vt SHARED IMPORTED)
set_target_properties(
  yunoo-ghostty-vt
  PROPERTIES IMPORTED_LOCATION "${YUNOO_GHOSTTY_JNILIBS}/${ANDROID_ABI}/libghostty-vt.so"
)

target_include_directories(
  YunooTerminal
  PRIVATE "${YUNOO_REPO_ROOT}/native/libghostty-vt/include"
)

target_link_libraries(YunooTerminal yunoo-ghostty-vt log)

# YunooTerminal is linked into NitroUIRuntime as a STATIC archive without --whole-archive,
# so lld drops YunooTerminalJni.cpp.o because its Java_* JNI exports are only resolved via dlsym.
target_sources(
  NitroUIRuntime
  PRIVATE "${CMAKE_CURRENT_LIST_DIR}/src/main/cpp/YunooTerminalJni.cpp"
)
target_include_directories(
  NitroUIRuntime
  PRIVATE "${YUNOO_REPO_ROOT}/native/libghostty-vt/include"
)
target_link_libraries(NitroUIRuntime PRIVATE yunoo-ghostty-vt log)
