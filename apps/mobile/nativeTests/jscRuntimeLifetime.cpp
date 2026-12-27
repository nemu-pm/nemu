// Built and run by src/lib/jscRuntimeLifetime.test.ts against the patched JSCRuntime.cpp.
#include "JSCRuntime.h"
#include <jsi/instrumentation.h>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <memory>
#include <string>
#include <thread>
#include <vector>

using namespace facebook;
using Clock = std::chrono::steady_clock;

static std::atomic<int> freed{0};
struct State : jsi::NativeState {
  ~State() override { freed++; }
};

static jsi::Value run(jsi::Runtime& rt, const char* source) {
  return rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(source), "test");
}

static void collect(jsi::Runtime& rt) {
  for (int i = 0; i < 4; i++) {
    rt.instrumentation().collectGarbage("test");
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    run(rt, "(function(){const a=[];for(let i=0;i<3e5;i++)a.push({i});return a.length})()");
  }
}

int main() {
  constexpr int count = 5000;
  auto rt = jsc::makeJSCRuntime(jsc::RuntimeConfig{});

  // Expo's shared objects: a registry holds the JS object weakly, and lets go
  // only once that object is collected and its native state destroyed.
  std::vector<std::unique_ptr<jsi::WeakObject>> registry;
  for (int i = 0; i < count; i++) {
    jsi::Object object(*rt);
    object.setNativeState(*rt, std::make_shared<State>());
    registry.push_back(std::make_unique<jsi::WeakObject>(*rt, object));
  }
  jsi::Object kept(*rt);
  jsi::WeakObject weakKept(*rt, kept);
  collect(*rt);
  int alive = 0;
  for (auto& weak : registry) alive += weak->lock(*rt).isObject();
  auto locked = weakKept.lock(*rt);
  const bool resolves =
      locked.isObject() && jsi::Object::strictEquals(*rt, locked.getObject(*rt), kept);
  std::printf("weak freed=%d alive=%d resolves=%d\n", freed.load(), alive, resolves);

  // Fabric on the main thread: releases while JS runs one long task.
  freed = 0;
  rt->drainMicrotasks();
  std::vector<jsi::Object> objects;
  for (int i = 0; i < count; i++) {
    jsi::Object object(*rt);
    object.setNativeState(*rt, std::make_shared<State>());
    objects.push_back(std::move(object));
  }
  long waited = 0;
  std::thread other([&] {
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    const auto start = Clock::now();
    objects.clear();
    waited = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - start).count();
  });
  run(*rt, "(function(){const end=Date.now()+1000;while(Date.now()<end);})()");
  other.join();
  rt->drainMicrotasks();
  collect(*rt);
  std::printf("release waited=%ld freed=%d\n", waited, freed.load());
}
