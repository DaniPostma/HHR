cmake_minimum_required(VERSION 3.16)

project(hhr_studio VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

find_package(Threads REQUIRED)

file(GLOB_RECURSE HHR_STUDIO_ALL_SOURCES CONFIGURE_DEPENDS
  "${CMAKE_CURRENT_SOURCE_DIR}/src/studio/*.cpp"
)

set(HHR_STUDIO_LIB_SOURCES ${HHR_STUDIO_ALL_SOURCES})
list(REMOVE_ITEM HHR_STUDIO_LIB_SOURCES "${CMAKE_CURRENT_SOURCE_DIR}/src/studio/main.cpp")

if(HHR_STUDIO_LIB_SOURCES)
  add_library(hhr_studio_core STATIC ${HHR_STUDIO_LIB_SOURCES})
else()
  add_library(hhr_studio_core INTERFACE)
endif()

if(HHR_STUDIO_LIB_SOURCES)
  target_include_directories(hhr_studio_core PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
  )
  target_compile_options(hhr_studio_core PRIVATE
    -Wall
    -Wextra
    -Wpedantic
    -Wno-missing-field-initializers
  )
  target_link_libraries(hhr_studio_core PUBLIC
    Threads::Threads
    dl
    util
  )
else()
  target_include_directories(hhr_studio_core INTERFACE
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
  )
  target_link_libraries(hhr_studio_core INTERFACE
    Threads::Threads
    dl
    util
  )
endif()

add_executable(hhr-studio
  "${CMAKE_CURRENT_SOURCE_DIR}/src/studio/main.cpp"
)
target_include_directories(hhr-studio PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/include"
)
target_compile_options(hhr-studio PRIVATE
  -Wall
  -Wextra
  -Wpedantic
)
target_link_libraries(hhr-studio PRIVATE
  hhr_studio_core
)

enable_testing()
file(GLOB_RECURSE HHR_STUDIO_TEST_SOURCES CONFIGURE_DEPENDS
  "${CMAKE_CURRENT_SOURCE_DIR}/tests/studio/*.cpp"
)

if(HHR_STUDIO_TEST_SOURCES)
  add_executable(hhr_studio_tests ${HHR_STUDIO_TEST_SOURCES})
  target_include_directories(hhr_studio_tests PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
    "${CMAKE_CURRENT_SOURCE_DIR}/tests/studio"
  )
  target_compile_options(hhr_studio_tests PRIVATE
    -Wall
    -Wextra
    -Wpedantic
  )
  target_link_libraries(hhr_studio_tests PRIVATE
    hhr_studio_core
  )
  add_test(NAME hhr_studio_unit_tests COMMAND hhr_studio_tests)
endif()
