#include "hhr/studio/core/EventBus.hpp"

#include <algorithm>

namespace hhr::studio::core {

EventBus::ScopedSubscription::ScopedSubscription(EventBus* bus, SubscriptionId id) noexcept
    : bus_(bus), id_(id) {}

EventBus::ScopedSubscription::ScopedSubscription(ScopedSubscription&& other) noexcept
    : bus_(other.bus_), id_(other.id_) {
  other.bus_ = nullptr;
  other.id_ = 0;
}

EventBus::ScopedSubscription& EventBus::ScopedSubscription::operator=(
    ScopedSubscription&& other) noexcept {
  if (this != &other) {
    reset();
    bus_ = other.bus_;
    id_ = other.id_;
    other.bus_ = nullptr;
    other.id_ = 0;
  }
  return *this;
}

EventBus::ScopedSubscription::~ScopedSubscription() {
  reset();
}

void EventBus::ScopedSubscription::reset() {
  if (bus_ && id_ != 0) {
    bus_->unsubscribe(id_);
  }
  bus_ = nullptr;
  id_ = 0;
}

EventBus::SubscriptionId EventBus::subscribe(const std::string& topic, RawHandler handler) {
  if (topic.empty() || !handler) {
    return 0;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  const SubscriptionId id = next_sub_id_++;
  subscribers_[topic].push_back(SubscriberEntry{id, topic, std::move(handler)});
  return id;
}

EventBus::ScopedSubscription EventBus::subscribe_scoped(const std::string& topic,
                                                        RawHandler handler) {
  return ScopedSubscription(this, subscribe(topic, std::move(handler)));
}

void EventBus::unsubscribe(SubscriptionId id) {
  if (id == 0) {
    return;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  for (auto it = subscribers_.begin(); it != subscribers_.end();) {
    auto& vec = it->second;
    vec.erase(
        std::remove_if(vec.begin(), vec.end(),
                       [id](const SubscriberEntry& entry) { return entry.id == id; }),
        vec.end());
    if (vec.empty()) {
      it = subscribers_.erase(it);
    } else {
      ++it;
    }
  }
}

std::uint64_t EventBus::publish(const std::string& topic, std::any payload) {
  StudioEventEnvelope env;
  env.topic = topic;
  env.payload_type = payload.has_value() ? std::type_index(payload.type()) : std::type_index(typeid(void));
  env.payload = std::move(payload);
  return publish_envelope(std::move(env));
}

std::uint64_t EventBus::enqueue_ui(const std::string& topic, std::any payload) {
  std::lock_guard<std::mutex> lock(mutex_);
  StudioEventEnvelope env;
  env.topic = topic;
  env.payload_type = payload.has_value() ? std::type_index(payload.type()) : std::type_index(typeid(void));
  env.payload = std::move(payload);
  env.sequence_id = next_seq_id_++;
  const std::uint64_t seq = env.sequence_id;
  ui_queue_.push_back(std::move(env));
  return seq;
}

std::uint64_t EventBus::publish_envelope(StudioEventEnvelope env) {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    env.sequence_id = next_seq_id_++;
  }
  dispatch_sync(env);
  return env.sequence_id;
}

void EventBus::dispatch_sync(const StudioEventEnvelope& env) {
  std::vector<RawHandler> targets;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto append_topic = [&](const std::string& key) {
      auto it = subscribers_.find(key);
      if (it == subscribers_.end()) {
        return;
      }
      for (const auto& entry : it->second) {
        targets.push_back(entry.handler);
      }
    };
    append_topic(env.topic);
    if (env.topic != "*") {
      append_topic("*");
    }
  }

  for (const auto& fn : targets) {
    if (fn) {
      fn(env);
    }
  }
}

std::size_t EventBus::drain_ui_queue(std::size_t max_events) {
  std::vector<StudioEventEnvelope> batch;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (ui_queue_.empty()) {
      return 0;
    }
    const std::size_t count = std::min(max_events, ui_queue_.size());
    batch.reserve(count);
    for (std::size_t i = 0; i < count; ++i) {
      batch.push_back(std::move(ui_queue_[i]));
    }
    ui_queue_.erase(ui_queue_.begin(), ui_queue_.begin() + static_cast<std::ptrdiff_t>(count));
  }

  for (const auto& env : batch) {
    dispatch_sync(env);
  }
  return batch.size();
}

std::size_t EventBus::pending_ui_count() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return ui_queue_.size();
}

std::size_t EventBus::subscriber_count(const std::string& topic) const {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = subscribers_.find(topic);
  return it == subscribers_.end() ? 0 : it->second.size();
}

std::uint64_t EventBus::total_published() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return next_seq_id_ - 1;
}

void EventBus::clear() {
  std::lock_guard<std::mutex> lock(mutex_);
  subscribers_.clear();
  ui_queue_.clear();
}

}  // namespace hhr::studio::core
