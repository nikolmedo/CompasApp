cmake_minimum_required(VERSION 3.20)

# compas-vst-host: the separate process that loads VST3 plugins for Compas.
# Built from the pinned Steinberg VST3 SDK submodules (MIT) in vst3sdk/, without the SDK's own CMake
# so that only the hosting sources are compiled and nothing is fetched at build time.

project(compas_vst_host LANGUAGES CXX)
if(APPLE)
  enable_language(OBJCXX)
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(MSVC)
  # One static runtime, so the helper needs no Visual C++ redistributable on the user's machine.
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

set(SDK ${CMAKE_CURRENT_SOURCE_DIR}/vst3sdk)

set(SDK_SOURCES
  ${SDK}/base/source/baseiids.cpp
  ${SDK}/base/source/fobject.cpp
  ${SDK}/base/source/fdebug.cpp
  ${SDK}/base/source/fstring.cpp
  ${SDK}/base/source/updatehandler.cpp
  ${SDK}/base/thread/source/flock.cpp
  ${SDK}/pluginterfaces/base/coreiids.cpp
  ${SDK}/pluginterfaces/base/funknown.cpp
  ${SDK}/pluginterfaces/base/ustring.cpp
  ${SDK}/pluginterfaces/base/conststringtable.cpp
  ${SDK}/public.sdk/source/common/commoniids.cpp
  ${SDK}/public.sdk/source/common/commonstringconvert.cpp
  ${SDK}/public.sdk/source/common/memorystream.cpp
  ${SDK}/public.sdk/source/vst/vstinitiids.cpp
  ${SDK}/public.sdk/source/vst/utility/stringconvert.cpp
  ${SDK}/public.sdk/source/vst/hosting/connectionproxy.cpp
  ${SDK}/public.sdk/source/vst/hosting/eventlist.cpp
  ${SDK}/public.sdk/source/vst/hosting/hostclasses.cpp
  ${SDK}/public.sdk/source/vst/hosting/module.cpp
  ${SDK}/public.sdk/source/vst/hosting/parameterchanges.cpp
  ${SDK}/public.sdk/source/vst/hosting/pluginterfacesupport.cpp
  ${SDK}/public.sdk/source/vst/hosting/plugprovider.cpp
  ${SDK}/public.sdk/source/vst/hosting/processdata.cpp
)

set(HOST_SOURCES host/main.cpp)

if(WIN32)
  list(APPEND SDK_SOURCES ${SDK}/public.sdk/source/vst/hosting/module_win32.cpp ${SDK}/public.sdk/source/common/threadchecker_win32.cpp)
  list(APPEND HOST_SOURCES host/ui_win32.cpp)
elseif(APPLE)
  list(APPEND SDK_SOURCES ${SDK}/public.sdk/source/vst/hosting/module_mac.mm ${SDK}/public.sdk/source/common/threadchecker_mac.mm)
  set_source_files_properties(${SDK}/public.sdk/source/vst/hosting/module_mac.mm PROPERTIES COMPILE_FLAGS "-fobjc-arc")
  list(APPEND HOST_SOURCES host/ui_mac.mm)
  set_source_files_properties(host/ui_mac.mm PROPERTIES COMPILE_FLAGS "-fobjc-arc")
endif()

add_executable(compas-vst-host ${HOST_SOURCES} ${SDK_SOURCES})
target_include_directories(compas-vst-host PRIVATE ${SDK})
target_compile_definitions(compas-vst-host PRIVATE $<$<CONFIG:Debug>:DEVELOPMENT=1> $<$<NOT:$<CONFIG:Debug>>:RELEASE=1>)

if(WIN32)
  target_compile_definitions(compas-vst-host PRIVATE UNICODE _UNICODE NOMINMAX)
  target_compile_definitions(compas-vst-host PRIVATE _CRT_SECURE_NO_WARNINGS)
  target_compile_options(compas-vst-host PRIVATE /utf-8 /W3)
  target_link_libraries(compas-vst-host PRIVATE ole32 shell32 user32)
elseif(APPLE)
  target_link_libraries(compas-vst-host PRIVATE "-framework Cocoa" "-framework CoreFoundation")
endif()

# compas-midi-host: the MIDI ports on Windows, outside Chromium, whose Web MIDI freezes the page on unplug there.
if(WIN32)
  add_executable(compas-midi-host midi/main.cpp)
  target_compile_definitions(compas-midi-host PRIVATE UNICODE _UNICODE NOMINMAX _CRT_SECURE_NO_WARNINGS)
  target_compile_options(compas-midi-host PRIVATE /utf-8 /W3)
  target_link_libraries(compas-midi-host PRIVATE winmm)
  install(TARGETS compas-midi-host RUNTIME DESTINATION .)
endif()

option(COMPAS_TEST_PLUGIN "Build the mda sample instruments used by native/test/smoke.cjs" OFF)
if(COMPAS_TEST_PLUGIN AND WIN32)
  add_subdirectory(test)
endif()

# `cmake --install native/build --config Release --prefix native/out` stages what the app ships in its vst-host folder:
# the helper and the SDK's MIT notice, which must travel with the binary.
install(TARGETS compas-vst-host RUNTIME DESTINATION .)
install(FILES ${SDK}/pluginterfaces/LICENSE.txt DESTINATION . RENAME VST3-SDK-LICENSE.txt)
