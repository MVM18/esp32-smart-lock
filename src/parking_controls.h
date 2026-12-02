#pragma once

#include <ArduinoJson.h>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace Parking {
enum class CommandType { Lock, Unlock, Gate, Lighting, Warning, TestBuzzer, MuteBuzzer };
enum class LightMode { Auto, On, Off };
constexpr float DEFAULT_DISTANCE_CM = 2.5f;

inline bool gateCloseDue(uint32_t now, uint32_t openedAt, bool entranceOccupied) {
    return !entranceOccupied && now - openedAt >= 10000;
}

struct Command {
    CommandType type = CommandType::Lock;
    bool automatic = false;
    bool potSource = true;
    bool enabled = true;
    float distanceCm = DEFAULT_DISTANCE_CM;
    int brightness = 50;
    int darkThreshold = 30;
    LightMode lightMode = LightMode::Auto;
    uint32_t durationMs = 0;
};

template <size_t N>
inline bool fields(JsonObjectConst object, const char* const (&allowed)[N]) {
    if (object.size() != N) return false;
    for (JsonPairConst pair : object) {
        bool found = false;
        for (const char* key : allowed) if (strcmp(pair.key().c_str(), key) == 0) found = true;
        if (!found) return false;
    }
    return true;
}

inline bool integer(JsonVariantConst value, int low, int high) {
    return value.is<int>() && !value.is<bool>() && value.as<int>() >= low && value.as<int>() <= high;
}

inline bool validDistance(JsonVariantConst value) {
    if (!value.is<double>()) return false;
    const double cm = value.as<double>();
    return cm >= 1 && cm <= 200 && std::floor(cm * 2) == cm * 2;
}

// Same bounded command contract as web/lib/device-commands.mjs. Only assign the
// output after validation, so a malformed command never partly changes settings.
inline bool parseCommand(const char* payload, size_t length, Command& output, const char*& error) {
    error = "invalid command fields or range";
    if (length == 0 || length > 256) { error = "payload must be 1-256 bytes"; return false; }
    JsonDocument doc;
    if (deserializeJson(doc, payload, length) || !doc.is<JsonObject>()) { error = "expected a JSON object"; return false; }
    const JsonObjectConst object = doc.as<JsonObjectConst>();
    if (!object["command"].is<const char*>()) { error = "missing command string"; return false; }
    const char* name = object["command"];
    Command next;
    if (strcmp(name, "lock") == 0 || strcmp(name, "unlock") == 0) {
        const char* const keys[] = {"command"};
        if (!fields(object, keys)) return false;
        next.type = strcmp(name, "lock") == 0 ? CommandType::Lock : CommandType::Unlock;
    } else if (strcmp(name, "set_gate_mode") == 0) {
        const char* const keys[] = {"command", "mode", "distanceCm"};
        if (!fields(object, keys) || !object["mode"].is<const char*>() || !validDistance(object["distanceCm"])) return false;
        const char* mode = object["mode"];
        if (strcmp(mode, "auto") != 0 && strcmp(mode, "manual") != 0) return false;
        next.type = CommandType::Gate;
        next.automatic = strcmp(mode, "auto") == 0;
        next.distanceCm = object["distanceCm"];
    } else if (strcmp(name, "set_lighting") == 0) {
        const char* const keys[] = {"command", "mode", "brightnessSource", "brightness", "darkThreshold"};
        if (!fields(object, keys) || !object["mode"].is<const char*>() || !object["brightnessSource"].is<const char*>()
            || !integer(object["brightness"], 0, 100) || !integer(object["darkThreshold"], 1, 99)) return false;
        const char* mode = object["mode"];
        if (strcmp(mode, "auto") == 0) next.lightMode = LightMode::Auto;
        else if (strcmp(mode, "on") == 0) next.lightMode = LightMode::On;
        else if (strcmp(mode, "off") == 0) next.lightMode = LightMode::Off;
        else return false;
        const char* source = object["brightnessSource"];
        if (strcmp(source, "pot") != 0 && strcmp(source, "web") != 0) return false;
        next.brightness = object["brightness"];
        if (next.brightness % 25 != 0) return false;
        next.type = CommandType::Lighting;
        next.potSource = strcmp(source, "pot") == 0;
        next.darkThreshold = object["darkThreshold"];
    } else if (strcmp(name, "set_warning") == 0) {
        const char* const keys[] = {"command", "enabled", "distanceCm"};
        if (!fields(object, keys) || !object["enabled"].is<bool>() || !validDistance(object["distanceCm"])) return false;
        next.type = CommandType::Warning;
        next.enabled = object["enabled"];
        next.distanceCm = object["distanceCm"];
    } else if (strcmp(name, "test_buzzer") == 0 || strcmp(name, "mute_buzzer") == 0) {
        const char* const keys[] = {"command", "durationMs"};
        const bool test = strcmp(name, "test_buzzer") == 0;
        if (!fields(object, keys) || !integer(object["durationMs"], test ? 100 : 1000, test ? 5000 : 60000)) return false;
        next.type = test ? CommandType::TestBuzzer : CommandType::MuteBuzzer;
        next.durationMs = object["durationMs"];
    } else { error = "unsupported command"; return false; }
    output = next;
    return true;
}

inline int brightnessStep(float percent, int previous = -1) {
    if (percent < 0) percent = 0;
    if (percent > 100) percent = 100;
    const int candidate = static_cast<int>(std::floor((percent + 12.5f) / 25.0f)) * 25;
    if (previous < 0) return candidate;
    // Two-percent margin around each midpoint prevents noisy knob flicker.
    if (candidate > previous && percent < previous + 14.5f) return previous;
    if (candidate < previous && percent > previous - 14.5f) return previous;
    return candidate;
}

inline bool darkness(bool previous, float lightPercent, int threshold) {
    if (lightPercent < threshold) return true;
    const int releaseThreshold = threshold > 95 ? 100 : threshold + 5;
    if (lightPercent >= releaseThreshold) return false;
    return previous;
}

inline uint32_t warningPeriod(float distanceCm, float thresholdCm) {
    if (distanceCm <= thresholdCm / 4.0f) return 150;
    if (distanceCm <= thresholdCm / 2.0f) return 450;
    return 900;
}
} // namespace Parking
