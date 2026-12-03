# Steinberg's mda sample instruments (MIT, part of the pinned SDK), built as one single-file .vst3 so the smoke test
# has a plugin that is known to make sound. Windows only: a macOS plugin must be a bundle.
file(GLOB MDA_SOURCES ${SDK}/public.sdk/samples/vst/mda-vst3/source/*.cpp)
add_library(mda-test SHARED ${MDA_SOURCES}
  ${SDK}/base/source/baseiids.cpp ${SDK}/base/source/fobject.cpp ${SDK}/base/source/fdebug.cpp ${SDK}/base/source/fstring.cpp
  ${SDK}/base/source/updatehandler.cpp ${SDK}/base/source/fstreamer.cpp ${SDK}/base/source/fbuffer.cpp ${SDK}/base/thread/source/flock.cpp
  ${SDK}/pluginterfaces/base/coreiids.cpp ${SDK}/pluginterfaces/base/funknown.cpp ${SDK}/pluginterfaces/base/ustring.cpp
  ${SDK}/pluginterfaces/base/conststringtable.cpp
  ${SDK}/public.sdk/source/common/commoniids.cpp ${SDK}/public.sdk/source/common/pluginview.cpp
  ${SDK}/public.sdk/source/common/commonstringconvert.cpp
  ${SDK}/public.sdk/source/main/pluginfactory.cpp ${SDK}/public.sdk/source/main/dllmain.cpp ${SDK}/public.sdk/source/main/moduleinit.cpp
  ${SDK}/public.sdk/source/vst/vstaudioeffect.cpp ${SDK}/public.sdk/source/vst/vstcomponent.cpp ${SDK}/public.sdk/source/vst/vstcomponentbase.cpp
  ${SDK}/public.sdk/source/vst/vstbus.cpp ${SDK}/public.sdk/source/vst/vstparameters.cpp ${SDK}/public.sdk/source/vst/vsteditcontroller.cpp
  ${SDK}/public.sdk/source/vst/vstinitiids.cpp ${SDK}/public.sdk/source/vst/vstnoteexpressiontypes.cpp
  ${SDK}/public.sdk/source/vst/vstpresetfile.cpp
  ${SDK}/public.sdk/source/vst/utility/stringconvert.cpp ${SDK}/public.sdk/source/vst/utility/vst2persistence.cpp)
target_include_directories(mda-test PRIVATE ${SDK} ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_compile_definitions(mda-test PRIVATE RELEASE=1 _CRT_SECURE_NO_WARNINGS NOMINMAX)
target_link_options(mda-test PRIVATE "/DEF:${CMAKE_CURRENT_SOURCE_DIR}/exports.def")
set_target_properties(mda-test PROPERTIES OUTPUT_NAME "mda" SUFFIX ".vst3")
