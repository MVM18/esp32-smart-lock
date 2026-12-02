#include <cassert>
#include <cstring>
#include <iostream>
#include "../../src/parking_controls.h"

int main() {
    using namespace Parking;
    const char* valid[] = {
        R"({"command":"lock"})", R"({"command":"unlock"})",
        R"({"command":"set_gate_mode","mode":"auto","distanceCm":2.5})",
        R"({"command":"set_lighting","mode":"auto","brightnessSource":"web","brightness":75,"darkThreshold":30})",
        R"({"command":"set_warning","enabled":true,"distanceCm":2.5})",
        R"({"command":"test_buzzer","durationMs":5000})",
        R"({"command":"mute_buzzer","durationMs":30000})"
    };
    Command command;
    const char* error = nullptr;
    for (size_t index = 0; index < 7; ++index) {
        assert(parseCommand(valid[index], strlen(valid[index]), command, error));
        assert(static_cast<int>(command.type) == static_cast<int>(index));
        if (command.type == CommandType::Gate || command.type == CommandType::Warning) assert(command.distanceCm == 2.5f);
        if (command.type == CommandType::TestBuzzer) assert(command.durationMs == 5000);
    }
    assert(command.durationMs == 30000);
    for (const char* boundary : {R"({"command":"set_gate_mode","mode":"auto","distanceCm":1})",
                                 R"({"command":"set_warning","enabled":true,"distanceCm":200})"}) {
        assert(parseCommand(boundary, strlen(boundary), command, error));
    }
    const char* invalid[] = {
        R"({"command":"set_warning","enabled":"true","distanceCm":40})",
        R"({"command":"set_gate_mode","mode":"auto","distanceCm":0})",
        R"({"command":"set_gate_mode","mode":"auto","distanceCm":2.25})",
        R"({"command":"set_warning","enabled":true,"distanceCm":true})",
        R"({"command":"set_warning","enabled":true,"distanceCm":200.5})",
        R"({"command":"set_gate_mode","mode":"other","distanceCm":20})",
        R"({"command":"set_lighting","mode":"on","brightnessSource":"web","brightness":26,"darkThreshold":30})",
        R"({"command":"set_lighting","mode":"on","brightnessSource":"web","brightness":50,"darkThreshold":100})",
        R"({"command":"test_buzzer","durationMs":5001})",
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
    assert(!gateCloseDue(10999, 1000, false));
    assert(gateCloseDue(11000, 1000, false));
    assert(!gateCloseDue(12000, 1000, true));
    assert(!gateCloseDue(9798, UINT32_MAX - 200, false));
    assert(gateCloseDue(9799, UINT32_MAX - 200, false));
    assert(warningPeriod(30, 40) == 900);
    assert(warningPeriod(15, 40) == 450);
    assert(warningPeriod(5, 40) == 150);
    std::cout << "PASS: all 7 firmware commands, invalid input isolation, brightness/light hysteresis, and buzzer timing\n";
}
