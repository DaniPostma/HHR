#pragma once

#include <any>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <typeindex>
#include <unordered_map>
#include <vector>

namespace hhr::studio::core {

struct StudioEventEnvelope {
  std::string topic;
  std::type_index payload_type{typeid(void)};
  std::any payload;
  std::uint64_t sequence_id = 0;
};

class EventBus {
 public:
  using SubscriptionId = std::uint64_t;
  using RawHandler = std::function<void(const StudioEventEnvelope&)>;

  class ScopedSubscription {
   public:
    ScopedSubscription() = default;
    ScopedSubscription(EventBus* bus, SubscriptionId id) noexcept;
    ScopedSubscription(const ScopedSubscription&) = delete;
    ScopedSubscription& operator=(const ScopedSubscription&) = delete;
    ScopedSubscription(ScopedSubscription&& other) noexcept;
    ScopedSubscription& operator=(ScopedSubscription&& other) noexcept;
    ~ScopedSubscription();

    void reset();
    [[nodiscard]] SubscriptionId id() const noexcept { return id_; }
    [[nodiscard]] bool active() const noexcept { return bus_ != nullptr && id_ != 0; }

   private:
    EventBus* bus_ = nullptr;
    SubscriptionId id_ = 0;
  };

  EventBus() = default;
  ~EventBus() = default;

  SubscriptionId subscribe(const std::string& topic, RawHandler handler);
  [[nodiscard]] ScopedSubscription subscribe_scoped(const std::string& topic, RawHandler handler);

  template <typename T>
  SubscriptionId subscribe_typed(const std::string& topic, std::function<void(const T&)> handler) {
    return subscribe(topic, [fn = std::move(handler)](const StudioEventEnvelope& env) {
      if (const auto* ptr = std::any_cast<T>(&env.payload)) {
        fn(*ptr);
      }
    });
  }

  void unsubscribe(SubscriptionId id);

  std::uint64_t publish(const std::string& topic, std::any payload = {});
  std::uint64_t enqueue_ui(const std::string& topic, std::any payload = {});

  template <typename T>
  std::uint64_t publish_typed(const std::string& topic, const T& value) {
    StudioEventEnvelope env;
    env.topic = topic;
    env.payload_type = std::type_index(typeid(T));
    env.payload = value;
    return publish_envelope(std::move(env));
  }

  std::size_t drain_ui_queue(std::size_t max_events = 256);
  [[nodiscard]] std::size_t pending_ui_count() const;
  [[nodiscard]] std::size_t subscriber_count(const std::string& topic) const;
  [[nodiscard]] std::uint64_t total_published() const;
  void clear();

 private:
  struct SubscriberEntry {
    SubscriptionId id = 0;
    std::string topic;
    RawHandler handler;
  };

  std::uint64_t publish_envelope(StudioEventEnvelope env);
  void dispatch_sync(const StudioEventEnvelope& env);

  mutable std::mutex mutex_;
  SubscriptionId next_sub_id_ = 1;
  std::uint64_t next_seq_id_ = 1;
  std::unordered_map<std::string, std::vector<SubscriberEntry>> subscribers_;
  std::vector<StudioEventEnvelope> ui_queue_;
};

}  // namespace hhr::studio::core
