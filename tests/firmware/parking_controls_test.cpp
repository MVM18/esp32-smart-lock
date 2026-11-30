#include <cassert>
#include <cstring>
#include <iostream>
#include "../../src/parking_controls.h"

int main() {
    using namespace Parking;
    const char* valid[] = {
        R"({"command":"lock"})", R"({"command":"unlock"})",
        R"({"command":"set_gate_mode","mode":"auto","distanceCm":20})",
        R"({"command":"set_lighting","mode":"auto","brightnessSource":"web","brightness":75,"darkThreshold":30})",
        R"({"command":"set_warning","enabled":true,"distanceCm":40})",
        R"({"command":"test_buzzer","durationMs":1000})",
        R"({"command":"mute_buzzer","durationMs":30000})"
    };
    Command command;
    const char* error = nullptr;
    for (size_t index = 0; index < 7; ++index) {
        assert(parseCommand(valid[index], strlen(valid[index]), command, error));
        assert(static_cast<int>(command.type) == static_cast<int>(index));
    }
    assert(command.durationMs == 30000);
    const char* invalid[] = {
        R"({"command":"set_warning","enabled":"true","distanceCm":40})",
        R"({"command":"set_gate_mode","mode":"auto","distanceCm":0})",
        R"({"command":"set_gate_mode","mode":"other","distanceCm":20})",
        R"({"command":"set_lighting","mode":"on","brightnessSource":"web","brightness":26,"darkThreshold":30})",
        R"({"command":"set_lighting","mode":"on","brightnessSource":"web","brightness":50,"darkThreshold":100})",
        R"({"command":"test_buzzer","durationMs":60000})",
        R"({"command":"mute_buzzer","durationMs":-1})",
        R"({"command":"lock","topic":"other/device"})", R"([])", R"({"command":"toggle"})", "{"
    };
    for (const char* value : invalid) {
        const Command before = command;
        assert(!parseCommand(value, strlen(value), command, error));
        assert(command.type == before.type && command.durationMs == before.durationMs);
    }
    assert(!parseCommand(valid[0], 257, command, error));
    for (int brightness : {0, 25, 50, 75, 100}) assert(brightnessStep(brightness) == brightness);
    assert(brightnessStep(63, 50) == 50); // Near the midpoint: retain old step.
    assert(brightnessStep(66, 50) == 75);
    assert(brightnessStep(37, 50) == 50);
    assert(brightnessStep(34, 50) == 25);
    assert(darkness(false, 20, 30));
    assert(darkness(true, 32, 30)); // Light threshold has a 5% release margin.
    assert(!darkness(true, 35, 30));
    assert(!darkness(true, 100, 99));
    assert(toggledLightMode(LightMode::Auto, false) == LightMode::On);
    assert(toggledLightMode(LightMode::Auto, true) == LightMode::Off);
    assert(toggledLightMode(LightMode::On, true) == LightMode::Off);
    assert(toggledLightMode(LightMode::Off, false) == LightMode::On);
    DebouncedButton button;
    assert(!button.update(true, 100));
    assert(!button.update(false, 120)); // Contact bounce must not count.
    assert(!button.update(true, 130));
    assert(!button.update(true, 179));
    assert(button.update(true, 180));
    assert(!button.update(true, 1000)); // Holding does not repeatedly toggle.
    assert(!button.update(false, 1010));
    assert(!button.update(false, 1060)); // Release is not another press.
    assert(!button.update(true, 1070));
    assert(button.update(true, 1120));
    DebouncedButton wrapped;
    assert(!wrapped.update(true, UINT32_MAX - 20));
    assert(wrapped.update(true, 40)); // Debounce survives millis() wraparound.
    assert(warningPeriod(30, 40) == 900);
    assert(warningPeriod(15, 40) == 450);
    assert(warningPeriod(5, 40) == 150);
    std::cout << "PASS: all 7 firmware commands, invalid input isolation, brightness/light hysteresis, manual light toggle, button debounce, and buzzer timing\n";
}
