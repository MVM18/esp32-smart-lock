#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include <cstring>
#include <time.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "parking_controls.h"
#include "secrets.h"

#ifndef USE_EMQX
#define USE_EMQX 0
#endif

#if defined(USE_SPLIT_SECRETS) && USE_SPLIT_SECRETS
#if USE_EMQX
#include "secrets_emqx.h"
#else
#include "secrets_aws.h"
#endif
#endif

constexpr char MQTT_DATA_TOPIC[] = "devices/BEC038-capstone-thing-medalla/data";
constexpr char MQTT_COMMAND_TOPIC[] = "devices/BEC038-capstone-thing-medalla/commands";
constexpr char MQTT_STATUS_TOPIC[] = "devices/BEC038-capstone-thing-medalla/state";
constexpr const char* MQTT_PROVIDER = USE_EMQX ? "EMQX" : "AWS";

// true: Wokwi-GUEST and passive piezo. false: secrets.h Wi-Fi and active buzzer.
// Configure the LDR separately: its polarity depends on its wiring, not Wi-Fi.
constexpr bool SIMULATION_MODE = false;
constexpr bool PASSIVE_BUZZER = SIMULATION_MODE;
// Bare LDR: 3V3 -> LDR -> GPIO35 junction -> 10k resistor -> GND.
// This gives LOW readings in darkness. Set true for the Wokwi LDR module,
// or for reversed divider wiring where the ADC rises in darkness.
constexpr bool LDR_DARK_IS_HIGH = false;
constexpr bool ENABLE_REMOTE_COMMANDS = true;

constexpr int SERVO_PIN = 13;
constexpr int BUTTON_PIN = 19;
constexpr int LED_PIN = 2;
constexpr int LIGHT_PIN = 25;
constexpr int ENTRANCE_TRIG_PIN = 18;
constexpr int ENTRANCE_ECHO_PIN = 23;
constexpr int WARNING_TRIG_PIN = 26;
constexpr int WARNING_ECHO_PIN = 33;
constexpr int LDR_PIN = 35;
constexpr int POT_PIN = 34;
constexpr int BUZZER_PIN = 27;
constexpr int GATE_CLOSED_ANGLE = 90;
constexpr int GATE_OPEN_ANGLE = 0;

// Servo owns timer 0. Both LEDs share timer 1; piezo uses timer 2.
// Do not use tone()/analogWrite(): their allocation can disturb the servo.
constexpr int LIGHT_CHANNEL = 2;
constexpr int STATUS_CHANNEL = 3;
constexpr int BUZZER_CHANNEL = 4;
constexpr unsigned long RETRY_MS = 5000;
constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long DEBOUNCE_MS = 50;
constexpr unsigned long SENSOR_GAP_MS = 70;
constexpr unsigned long ECHO_TIMEOUT_US = 30000;
constexpr unsigned long SENSOR_STALE_MS = 500;
constexpr uint32_t STATUS_INTERVAL_MS = 5000;
// AWS IoT Core allows one retained publish per second on a given topic.
constexpr uint32_t STATUS_MIN_PUBLISH_MS = 1100;
constexpr time_t MIN_VALID_TIME = 1704067200;
// TLS crypto can remain runnable inside client.connect() for longer than the
// task-watchdog interval in Wokwi. At priority 1 it starves IDLE0, even though
// networkTask() delays between calls. Share idle priority so the scheduler can
// run IDLE0 during that computation; leave both watchdogs enabled.
constexpr UBaseType_t NETWORK_TASK_PRIORITY = tskIDLE_PRIORITY;
constexpr BaseType_t NETWORK_TASK_CORE = 0;
// Wokwi emulates TLS crypto much more slowly than physical hardware, and the
// idle-sharing worker also deliberately gives CPU time to the idle task.
// The installed WiFiClientSecure library defaults to 120 seconds; the previous
// 10-second override was too short for this simulation setup.
constexpr unsigned long TLS_HANDSHAKE_TIMEOUT_SECONDS = SIMULATION_MODE ? 120 : 15;
constexpr uint16_t MQTT_SOCKET_TIMEOUT_SECONDS = SIMULATION_MODE ? 15 : 5;

WiFiClientSecure net;
PubSubClient client(net);
Servo smartLockServo;
QueueHandle_t commandQueue = nullptr;
QueueHandle_t publishQueue = nullptr;
QueueHandle_t statusQueue = nullptr;
struct PublishRequest { bool unlocked; };
struct DeviceStatus { char payload[480]; bool unlocked; };

// Only loop() accesses the hardware state. Only networkTask() accesses MQTT/TLS.
// Queues transfer validated commands and the latest legacy button event.
enum LockState { LOCKED, UNLOCKED };
LockState currentLockState = LOCKED;
uint32_t gateOpenedAt = 0;
bool statusChanged = true;
uint32_t lastStatusSample = 0;
bool automaticGate = true;
float gateDistanceCm = Parking::DEFAULT_DISTANCE_CM;
Parking::LightMode lightMode = Parking::LightMode::Auto;
bool potSource = true;
int webBrightness = 50;
int darkThreshold = 30;
bool warningEnabled = true;
float warningDistanceCm = Parking::DEFAULT_DISTANCE_CM;
float filteredPot = -1;
float filteredLdr = -1;
float lightPercent = 0;
int potBrightness = 50;
int masterBrightness = 50;
bool dark = false;
bool lightsOn = false;
bool buzzerOn = false;
bool testActive = false;
bool muteActive = false;
uint32_t testStarted = 0, testDuration = 0, muteStarted = 0, muteDuration = 0;
unsigned long lastAnalogRead = 0, lastHardwareLog = 0;
int previousReading = HIGH, stableButtonState = HIGH;
unsigned long lastButtonChange = 0;
uint32_t gateSequence = 0;
int entranceConfirmations = 0;
int previousServoAngle = -1;

struct RangeSensor {
    const int trigPin, echoPin;
    volatile bool listening = false, rose = false, ready = false;
    volatile uint32_t riseUs = 0, pulseUs = 0;
    float distanceCm = -1;
    uint32_t sampledAt = 0, sequence = 0;
    RangeSensor(int trig, int echo) : trigPin(trig), echoPin(echo) {}
};
RangeSensor entrance(ENTRANCE_TRIG_PIN, ENTRANCE_ECHO_PIN);
RangeSensor proximity(WARNING_TRIG_PIN, WARNING_ECHO_PIN);
portMUX_TYPE echoMux = portMUX_INITIALIZER_UNLOCKED;
RangeSensor* measuring = nullptr;
bool entranceNext = true;
uint32_t triggerStartedUs = 0, lastTriggerMs = 0;

const char* lockStatus() { return currentLockState == LOCKED ? "LOCKED" : "UNLOCKED"; }

void IRAM_ATTR captureEcho(RangeSensor& sensor) {
    const bool high = digitalRead(sensor.echoPin);
    const uint32_t now = micros();
    portENTER_CRITICAL_ISR(&echoMux);
    if (sensor.listening) {
        if (high) { sensor.riseUs = now; sensor.rose = true; }
        else if (sensor.rose) {
            sensor.pulseUs = now - sensor.riseUs;
            sensor.ready = true;
            sensor.listening = false;
        }
    }
    portEXIT_CRITICAL_ISR(&echoMux);
}
void IRAM_ATTR entranceEchoISR() { captureEcho(entrance); }
void IRAM_ATTR proximityEchoISR() { captureEcho(proximity); }

bool rangeFresh(const RangeSensor& sensor, uint32_t now) {
    return sensor.distanceCm >= 2 && now - sensor.sampledAt <= SENSOR_STALE_MS;
}

void updateOutputs() {
    const int lightDuty = masterBrightness * 255 / 100;
    const int statusDuty = potBrightness * 255 / 100;
    ledcWrite(LIGHT_CHANNEL, lightsOn ? lightDuty : 0);
    ledcWrite(STATUS_CHANNEL, currentLockState == UNLOCKED ? statusDuty : 0);
    const int angle = currentLockState == LOCKED ? GATE_CLOSED_ANGLE : GATE_OPEN_ANGLE;
    if (angle != previousServoAngle && smartLockServo.attached()) {
        smartLockServo.write(angle);
        previousServoAngle = angle;
        Serial.printf("Servo GPIO %d: %d degrees (%s).\n", SERVO_PIN, angle, lockStatus());
    }
}

void setGate(bool unlocked, bool manual, uint32_t now) {
    if (manual) {
        automaticGate = false;
        entranceConfirmations = 0;
    }
    if (unlocked && currentLockState == LOCKED) gateOpenedAt = now;
    currentLockState = unlocked ? UNLOCKED : LOCKED;
    statusChanged = true;
    updateOutputs();
}

void serviceUltrasonic(uint32_t now) {
    if (measuring) {
        bool ready;
        uint32_t pulse;
        portENTER_CRITICAL(&echoMux);
        ready = measuring->ready;
        pulse = measuring->pulseUs;
        portEXIT_CRITICAL(&echoMux);
        if (ready || static_cast<uint32_t>(micros() - triggerStartedUs) >= ECHO_TIMEOUT_US) {
            portENTER_CRITICAL(&echoMux);
            measuring->listening = false;
            measuring->ready = false;
            portEXIT_CRITICAL(&echoMux);
            const float cm = ready ? pulse / 58.0f : -1;
            measuring->distanceCm = cm >= 2 && cm <= 400 ? cm : -1;
            measuring->sampledAt = now;
            ++measuring->sequence;
            measuring = nullptr;
        }
    }
    if (!measuring && now - lastTriggerMs >= SENSOR_GAP_MS) {
        measuring = entranceNext ? &entrance : &proximity;
        entranceNext = !entranceNext;
        portENTER_CRITICAL(&echoMux);
        measuring->ready = false;
        measuring->rose = false;
        measuring->listening = true;
        portEXIT_CRITICAL(&echoMux);
        triggerStartedUs = micros();
        lastTriggerMs = now;
        digitalWrite(measuring->trigPin, LOW);
        delayMicroseconds(2);
        digitalWrite(measuring->trigPin, HIGH);
        delayMicroseconds(10);
        digitalWrite(measuring->trigPin, LOW);
    }
    if (entrance.sequence != gateSequence) {
        gateSequence = entrance.sequence;
        if (automaticGate && rangeFresh(entrance, now) && entrance.distanceCm <= gateDistanceCm)
            ++entranceConfirmations;
        else entranceConfirmations = 0;
        if (automaticGate && entranceConfirmations >= 2 && currentLockState == LOCKED) {
            setGate(true, false, now);
            Serial.println("Entrance detected: gate opened. Auto-close timer started.");
        }
    }
}

void serviceAutoClose(uint32_t now) {
    const bool entranceOccupied = rangeFresh(entrance, now) && entrance.distanceCm <= gateDistanceCm;
    if (currentLockState == UNLOCKED && Parking::gateCloseDue(now, gateOpenedAt, entranceOccupied)) {
        setGate(false, false, now);
        Serial.println("Gate closed automatically.");
    }
}

void serviceAnalog(uint32_t now) {
    if (now - lastAnalogRead < 50) return;
    lastAnalogRead = now;
    const bool previousLightsOn = lightsOn;
    const int previousBrightness = masterBrightness;
    const int pot = analogRead(POT_PIN), ldr = analogRead(LDR_PIN);
    filteredPot = filteredPot < 0 ? pot : filteredPot * 0.75f + pot * 0.25f;
    filteredLdr = filteredLdr < 0 ? ldr : filteredLdr * 0.75f + ldr * 0.25f;
    const float potPercent = filteredPot * 100.0f / 4095.0f;
    const int nextStep = Parking::brightnessStep(potPercent, potBrightness);
    if (nextStep != potBrightness) {
        potBrightness = nextStep;
        Serial.printf("Potentiometer brightness: %d%%.\n", potBrightness);
    }
    const float adcPercent = filteredLdr * 100.0f / 4095.0f;
    lightPercent = LDR_DARK_IS_HIGH ? 100.0f - adcPercent : adcPercent;
    dark = Parking::darkness(dark, lightPercent, darkThreshold);
    lightsOn = lightMode == Parking::LightMode::On || (lightMode == Parking::LightMode::Auto && dark);
    masterBrightness = potSource ? potBrightness : webBrightness;
    updateOutputs();
    if (previousLightsOn != lightsOn || previousBrightness != masterBrightness) {
        statusChanged = true;
        Serial.printf("Lighting GPIO25: %d%%; ambient light=%.0f%%, dark threshold=%d%%, mode=%s.\n",
                      lightsOn ? masterBrightness : 0, lightPercent, darkThreshold,
                      lightMode == Parking::LightMode::Auto ? "AUTO" : lightMode == Parking::LightMode::On ? "ON" : "OFF");
    }
}

void serviceBuzzer(uint32_t now) {
    if (testActive && now - testStarted >= testDuration) testActive = false;
    if (muteActive && now - muteStarted >= muteDuration) muteActive = false;
    bool next = false;
    if (testActive) next = true;
    else if (!muteActive && warningEnabled && rangeFresh(proximity, now) && proximity.distanceCm <= warningDistanceCm) {
        const uint32_t period = Parking::warningPeriod(proximity.distanceCm, warningDistanceCm);
        next = (now % period) < 80;
    }
    if (next != buzzerOn) {
        buzzerOn = next;
        if (PASSIVE_BUZZER) ledcWrite(BUZZER_CHANNEL, next ? 128 : 0);
        else digitalWrite(BUZZER_PIN, next ? HIGH : LOW);
    }
}

bool queueCommand(const char* payload, size_t length, const char* source, Parking::CommandType* acceptedType = nullptr) {
    Parking::Command command;
    const char* error;
    if (!Parking::parseCommand(payload, length, command, error)) {
        Serial.printf("Rejected %s command: %s.\n", source, error);
        return false;
    }
    if (xQueueSend(commandQueue, &command, 0) != pdTRUE) {
        Serial.println("Command queue full; command rejected.");
        return false;
    }
    if (acceptedType) *acceptedType = command.type;
    return true;
}

void applyCommand(const Parking::Command& command, uint32_t now) {
    statusChanged = true;
    switch (command.type) {
        case Parking::CommandType::Lock:
        case Parking::CommandType::Unlock:
            setGate(command.type == Parking::CommandType::Unlock, true, now);
            Serial.printf("Command applied: %s; gate mode MANUAL.\n", lockStatus());
            break;
        case Parking::CommandType::Gate:
            automaticGate = command.automatic;
            gateDistanceCm = command.distanceCm;
            entranceConfirmations = 0;
            gateSequence = entrance.sequence;
            Serial.printf("Gate mode %s; entrance threshold %.1f cm.\n", automaticGate ? "AUTO" : "MANUAL", gateDistanceCm);
            break;
        case Parking::CommandType::Lighting:
            lightMode = command.lightMode;
            potSource = command.potSource;
            webBrightness = command.brightness;
            darkThreshold = command.darkThreshold;
            dark = lightPercent < darkThreshold;
            // Force the next loop to update LEDs with the complete new settings.
            lastAnalogRead = now - 50;
            Serial.printf("Lighting mode %s, source %s, web brightness %d%%, darkness below %d%%.\n",
                          lightMode == Parking::LightMode::Auto ? "AUTO" : lightMode == Parking::LightMode::On ? "ON" : "OFF",
                          potSource ? "POT" : "WEB", webBrightness, darkThreshold);
            break;
        case Parking::CommandType::Warning:
            warningEnabled = command.enabled;
            warningDistanceCm = command.distanceCm;
            Serial.printf("Proximity warning %s; threshold %.1f cm.\n", warningEnabled ? "ENABLED" : "DISABLED", warningDistanceCm);
            break;
        case Parking::CommandType::TestBuzzer:
            muteActive = false;
            testActive = true; testStarted = now; testDuration = command.durationMs;
            Serial.printf("Buzzer test: %lu ms.\n", static_cast<unsigned long>(testDuration));
            break;
        case Parking::CommandType::MuteBuzzer:
            testActive = false;
            muteActive = true; muteStarted = now; muteDuration = command.durationMs;
            Serial.printf("Buzzer muted: %lu ms.\n", static_cast<unsigned long>(muteDuration));
            break;
    }
}

void serviceButton(uint32_t now) {
    const int reading = digitalRead(BUTTON_PIN);
    if (reading != previousReading) { lastButtonChange = now; previousReading = reading; }
    if (now - lastButtonChange >= DEBOUNCE_MS && reading != stableButtonState) {
        stableButtonState = reading;
        if (reading == LOW) {
            setGate(currentLockState == LOCKED, true, now);
            PublishRequest request{currentLockState == UNLOCKED};
            xQueueOverwrite(publishQueue, &request);
            Serial.printf("Button request: %s; gate mode MANUAL.\n", lockStatus());
        }
    }
}

void queueDeviceStatus(uint32_t now) {
    if (!statusChanged && now - lastStatusSample < STATUS_INTERVAL_MS) return;
    const time_t timestamp = time(nullptr);
    if (timestamp < MIN_VALID_TIME) return;
    lastStatusSample = now;
    statusChanged = false;
    JsonDocument snapshot;
    snapshot["status"] = lockStatus();
    snapshot["at"] = timestamp;
    snapshot["gateMode"] = automaticGate ? "auto" : "manual";
    snapshot["gateThreshold"] = gateDistanceCm;
    if (rangeFresh(entrance, now)) snapshot["entranceCm"] = lroundf(entrance.distanceCm * 10) / 10.0;
    if (rangeFresh(proximity, now)) snapshot["proximityCm"] = lroundf(proximity.distanceCm * 10) / 10.0;
    snapshot["lightPercent"] = lroundf(lightPercent);
    snapshot["darkThreshold"] = darkThreshold;
    snapshot["lightMode"] = lightMode == Parking::LightMode::Auto ? "auto" : lightMode == Parking::LightMode::On ? "on" : "off";
    snapshot["brightnessSource"] = potSource ? "pot" : "web";
    snapshot["brightness"] = lightsOn ? masterBrightness : 0;
    snapshot["potBrightness"] = potBrightness;
    snapshot["warningEnabled"] = warningEnabled;
    snapshot["warningThreshold"] = warningDistanceCm;
    const bool warningDetected = warningEnabled && rangeFresh(proximity, now) && proximity.distanceCm <= warningDistanceCm;
    snapshot["alarm"] = testActive ? "test" : muteActive ? "muted" : warningDetected ? "warning" : "silent";
    DeviceStatus report{};
    report.unlocked = currentLockState == UNLOCKED;
    if (measureJson(snapshot) < sizeof(report.payload)) {
        serializeJson(snapshot, report.payload);
        xQueueOverwrite(statusQueue, &report);
    }
}

void serviceSerial() {
    static char line[257];
    static size_t length = 0;
    static bool discard = false;
    for (int budget = 0; budget < 96 && Serial.available(); ++budget) {
        const char c = Serial.read();
        if (c == '\r') continue;
        if (c == '\n') {
            if (discard) Serial.println("Rejected serial command: line exceeds 256 bytes.");
            else if (length) queueCommand(line, length, "serial");
            length = 0; discard = false;
        } else if (!discard) {
            if (length < 256) line[length++] = c;
            else discard = true;
        }
    }
}

void logHardware(uint32_t now) {
    if (now - lastHardwareLog < 2000) return;
    lastHardwareLog = now;
    Serial.printf("Hardware: gate=%s (%s), entrance=%.1fcm, proximity=%.1fcm, light=%.0f%% (ADC %.0f, threshold %d%%), "
                  "lighting=%s, brightness=%d%% (%s), buzzer=%s. (-1cm means unavailable)\n",
                  lockStatus(), automaticGate ? "AUTO" : "MANUAL",
                  rangeFresh(entrance, now) ? entrance.distanceCm : -1,
                  rangeFresh(proximity, now) ? proximity.distanceCm : -1,
                  lightPercent, filteredLdr, darkThreshold, lightsOn ? "ON" : "OFF", masterBrightness,
                  potSource ? "POT" : "WEB", buzzerOn ? "ON" : "OFF");
}

// All fields below are owned by the network task.
bool statusPending = false;
bool pendingUnlocked = false;
bool wifiWasConnected = false, clockStarted = false;
bool mqttAttempted = false, publishAttempted = false;
uint32_t lastWiFiAttempt = 0, lastMQTTAttempt = 0, lastPublishAttempt = 0, lastClockNotice = 0;

void connectToWiFi() {
    Serial.println(SIMULATION_MODE ? "Connecting to Wokwi-GUEST..." : "Connecting to configured Wi-Fi...");
    if (SIMULATION_MODE) WiFi.begin("Wokwi-GUEST", "");
    else WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastWiFiAttempt = millis();
}

void messageHandler(char* topic, byte* payload, unsigned int length) {
    if (!ENABLE_REMOTE_COMMANDS || strcmp(topic, MQTT_COMMAND_TOPIC) != 0) return;
    Parking::CommandType acceptedType;
    if (queueCommand(reinterpret_cast<const char*>(payload), length, "cloud", &acceptedType)) {
        // Never publish /data in response to cloud commands. The existing rule
        // can otherwise echo commands forever. Hardware/Serial remains local.
        if (acceptedType == Parking::CommandType::Lock || acceptedType == Parking::CommandType::Unlock) {
            statusPending = false;
            xQueueReset(publishQueue);
        }
        Serial.println("Cloud command accepted for hardware processing.");
    }
}

void connectToBroker() {
    if (WiFi.status() != WL_CONNECTED || time(nullptr) < MIN_VALID_TIME) return;
    if (mqttAttempted && millis() - lastMQTTAttempt < RETRY_MS) return;
    mqttAttempted = true;
    Serial.printf("Connecting to %s over TLS (handshake budget %lu seconds)...\n", MQTT_PROVIDER, TLS_HANDSHAKE_TIMEOUT_SECONDS);
    const uint32_t attemptStarted = millis();
#if USE_EMQX
    const bool connected = client.connect(EMQX_CLIENT_ID, EMQX_USERNAME, EMQX_PASSWORD);
#else
    const bool connected = client.connect(AWS_IOT_CLIENT_ID);
#endif
    if (connected) {
        Serial.printf("%s MQTT connected.\n", MQTT_PROVIDER);
        if (ENABLE_REMOTE_COMMANDS) {
            if (!client.subscribe(MQTT_COMMAND_TOPIC)) {
                Serial.println("Subscription request failed; retrying later.");
                client.disconnect();
            } else Serial.printf("Subscription requested: %s\n", MQTT_COMMAND_TOPIC);
        }
    } else {
        Serial.printf("%s MQTT failed, state=%d, attempt took %lu ms; retry in 5 seconds.\n",
                      MQTT_PROVIDER, client.state(), static_cast<unsigned long>(millis() - attemptStarted));
        char tlsDescription[160] = {};
        const int tlsError = net.lastError(tlsDescription, sizeof(tlsDescription));
        if (tlsError < 0) {
            Serial.printf("TLS diagnostic: code=%d, %s\n", tlsError, tlsDescription);
            if (tlsError == -1)
                Serial.println("TLS/transport setup returned -1; a handshake timeout is one possible cause, not proof of a bad certificate.");
        }
    }
    lastMQTTAttempt = millis();
}

void collectButtonStatus() {
    PublishRequest request;
    if (xQueueReceive(publishQueue, &request, 0) == pdTRUE) {
        pendingUnlocked = request.unlocked;
        statusPending = true;
        publishAttempted = false;
    }
}

void publishMessage() {
    if (!statusPending || !client.connected()) return;
    if (publishAttempted && millis() - lastPublishAttempt < RETRY_MS) return;
    publishAttempted = true; lastPublishAttempt = millis();
    const char* payload = pendingUnlocked ? "{\"status\":\"UNLOCKED\"}" : "{\"status\":\"LOCKED\"}";
    if (client.publish(MQTT_DATA_TOPIC, payload, false)) {
        statusPending = false;
        Serial.printf("Published %s: %s\n", MQTT_DATA_TOPIC, payload);
    }
}

void publishDeviceStatus() {
    DeviceStatus report;
    if (xQueuePeek(statusQueue, &report, 0) != pdTRUE) return;
    // The loop may replace the snapshot while this task publishes it. Track the
    // last successful message rather than consuming a possibly newer snapshot.
    static char lastPayload[sizeof(report.payload)] = {};
    static uint32_t lastSent = 0;
    static bool lastUnlocked = false, published = false;
    const uint32_t now = millis();
    if (strcmp(lastPayload, report.payload) == 0 || now - lastSent < STATUS_MIN_PUBLISH_MS) return;
    lastSent = now;
    if (client.publish(MQTT_STATUS_TOPIC, report.payload, true)) {
        if (!published || report.unlocked != lastUnlocked) {
            Serial.printf("Sent gate report %s to %s.\n", report.unlocked ? "UNLOCKED" : "LOCKED", MQTT_STATUS_TOPIC);
        }
        strcpy(lastPayload, report.payload);
        lastUnlocked = report.unlocked;
        published = true;
    }
}

void serviceNetwork() {
    collectButtonStatus();
    if (WiFi.status() != WL_CONNECTED) {
        if (wifiWasConnected) { net.stop(); wifiWasConnected = false; Serial.println("Wi-Fi lost; hardware controls continue."); }
        if (millis() - lastWiFiAttempt >= WIFI_RETRY_MS) connectToWiFi();
        return;
    }
    if (!wifiWasConnected) { wifiWasConnected = true; mqttAttempted = false; Serial.println("Wi-Fi connected."); }
    if (!clockStarted) {
        configTime(0, 0, "pool.ntp.org", "time.nist.gov");
        clockStarted = true; lastClockNotice = millis();
        Serial.println("Synchronizing clock before TLS...");
    }
    if (time(nullptr) < MIN_VALID_TIME) {
        if (millis() - lastClockNotice >= WIFI_RETRY_MS) {
            Serial.println("Waiting for network time; hardware controls continue.");
            lastClockNotice = millis();
        }
        return;
    }
    if (!client.connected()) connectToBroker();
    collectButtonStatus();
    if (client.connected() && client.loop()) {
        publishMessage();
        publishDeviceStatus();
    }
}

void networkTask(void*) {
    Serial.printf("%s network worker: core %d, priority %u (idle-sharing).\n",
                  MQTT_PROVIDER, xPortGetCoreID(), static_cast<unsigned int>(uxTaskPriorityGet(nullptr)));
#if USE_EMQX
    net.setCACert(EMQX_CA);
    client.setServer(EMQX_HOST, 8883);
#else
    net.setCACert(AWS_CERT_CA);
    net.setCertificate(AWS_CERT_CRT);
    net.setPrivateKey(AWS_CERT_PRIVATE);
    client.setServer(AWS_IOT_ENDPOINT, 8883);
#endif
    net.setHandshakeTimeout(TLS_HANDSHAKE_TIMEOUT_SECONDS);
    client.setCallback(messageHandler);
    client.setSocketTimeout(MQTT_SOCKET_TIMEOUT_SECONDS);
    client.setKeepAlive(30);
    if (!client.setBufferSize(640)) Serial.println("MQTT buffer allocation failed.");
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    connectToWiFi();
    for (;;) { serviceNetwork(); vTaskDelay(pdMS_TO_TICKS(10)); }
}

void setup() {
    Serial.begin(115200);
    Serial.println("Parking firmware: idle-sharing TLS worker v2 (extended handshake).");
    commandQueue = xQueueCreate(8, sizeof(Parking::Command));
    publishQueue = xQueueCreate(1, sizeof(PublishRequest));
    statusQueue = xQueueCreate(1, sizeof(DeviceStatus));
    if (!commandQueue || !publishQueue || !statusQueue) {
        Serial.println("Queue allocation failed; hardware initialization stopped.");
        for (;;) delay(1000);
    }
    pinMode(BUTTON_PIN, INPUT_PULLUP);
    pinMode(ENTRANCE_TRIG_PIN, OUTPUT); pinMode(ENTRANCE_ECHO_PIN, INPUT);
    pinMode(WARNING_TRIG_PIN, OUTPUT); pinMode(WARNING_ECHO_PIN, INPUT);
    digitalWrite(ENTRANCE_TRIG_PIN, LOW); digitalWrite(WARNING_TRIG_PIN, LOW);
    attachInterrupt(digitalPinToInterrupt(ENTRANCE_ECHO_PIN), entranceEchoISR, CHANGE);
    attachInterrupt(digitalPinToInterrupt(WARNING_ECHO_PIN), proximityEchoISR, CHANGE);
    analogReadResolution(12);
    analogSetPinAttenuation(POT_PIN, ADC_11db);
    analogSetPinAttenuation(LDR_PIN, ADC_11db);
    ESP32PWM::allocateTimer(0);
    smartLockServo.setPeriodHertz(50);
    smartLockServo.attach(SERVO_PIN, 500, 2400);
    if (!smartLockServo.attached()) Serial.println("ERROR: servo PWM attachment failed.");
    ledcSetup(LIGHT_CHANNEL, 5000, 8); ledcAttachPin(LIGHT_PIN, LIGHT_CHANNEL);
    ledcSetup(STATUS_CHANNEL, 5000, 8); ledcAttachPin(LED_PIN, STATUS_CHANNEL);
    if (PASSIVE_BUZZER) {
        ledcSetup(BUZZER_CHANNEL, 2500, 8); ledcAttachPin(BUZZER_PIN, BUZZER_CHANNEL);
        ledcWrite(BUZZER_CHANNEL, 0);
    } else { pinMode(BUZZER_PIN, OUTPUT); digitalWrite(BUZZER_PIN, LOW); }
    updateOutputs();
    Serial.printf("LDR GPIO35: %s; GPIO25 AUTO lighting switches on below %d%% light.\n",
                  LDR_DARK_IS_HIGH ? "darkness raises ADC" : "darkness lowers ADC (bare LDR divider)", darkThreshold);
    Serial.printf("Parking controller initialized: AUTO gate (%.1f cm), AUTO lights (30%%), POT brightness, warning %.1f cm.\n",
                  gateDistanceCm, warningDistanceCm);
    Serial.println("Set distance/light/knob values by clicking the Wokwi components.");
    Serial.println("Serial accepts the same newline-terminated JSON commands as the website.");
    if (xTaskCreatePinnedToCore(networkTask, "aws-network", 12288, nullptr,
                              NETWORK_TASK_PRIORITY, nullptr, NETWORK_TASK_CORE) != pdPASS)
        Serial.println("Network task could not start; local controls remain available.");
}

void loop() {
    const uint32_t now = millis();
    serviceSerial();
    Parking::Command command;
    for (int count = 0; count < 8 && xQueueReceive(commandQueue, &command, 0) == pdTRUE; ++count) applyCommand(command, now);
    serviceButton(now);
    serviceUltrasonic(now);
    serviceAutoClose(now);
    serviceAnalog(now);
    serviceBuzzer(now);
    queueDeviceStatus(now);
    logHardware(now);
    delay(1);
}
