#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include <cstring>
#include <time.h>
#include "secrets.h"

#define AWS_IOT_PUBLISH_TOPIC "devices/BEC038-capstone-thing-medalla/data"
#define AWS_IOT_SUBSCRIBE_TOPIC "devices/BEC038-capstone-thing-medalla/commands"

// MQTT commands remain enabled as configured.
constexpr bool ENABLE_REMOTE_COMMANDS = true;
// Local hardware test: button moves servo immediately, without an AWS rule.
// Set false for the Session 18 button -> AWS rule -> servo demonstration.
constexpr bool LOCAL_SERVO_CONTROL = true;
// GPIO connections match diagram.json.
constexpr int SERVO_PIN = 13;
constexpr int BUTTON_PIN = 19;
constexpr int LED_PIN = 2;
constexpr int SERVO_POS_LOCKED = 0;
constexpr int SERVO_POS_UNLOCKED = 90;
constexpr unsigned long RETRY_MS = 5000;
constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long DEBOUNCE_MS = 50;
constexpr time_t MIN_VALID_TIME = 1704067200; // 2024-01-01 UTC

WiFiClientSecure net;
PubSubClient client(net);
Servo smartLockServo;
enum LockState { LOCKED, UNLOCKED };
LockState currentLockState = LOCKED;
bool statusPending = true; // Initial status once, then changed states only.
bool wifiWasConnected = false;
bool clockStarted = false;
bool mqttAttempted = false;
bool publishAttempted = false;
unsigned long lastWiFiAttempt = 0;
unsigned long lastMQTTAttempt = 0;
unsigned long lastPublishAttempt = 0;
unsigned long lastClockNotice = 0;
int previousReading = HIGH;
int stableButtonState = HIGH;
unsigned long lastButtonChange = 0;

const char* lockStatus() {
    return currentLockState == LOCKED ? "LOCKED" : "UNLOCKED";
}

void updateLockOutputs(bool moveServo) {
    digitalWrite(LED_PIN, currentLockState == UNLOCKED ? HIGH : LOW);
    if (moveServo) {
        const int angle = currentLockState == LOCKED
                              ? SERVO_POS_LOCKED : SERVO_POS_UNLOCKED;
        smartLockServo.write(angle);
        Serial.printf("Servo GPIO %d: %d degrees (%s).\n",
                      SERVO_PIN, angle, lockStatus());
    }
}

void connectToWiFi() {
    Serial.println("Connecting to Wi-Fi...");
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastWiFiAttempt = millis();
}

void messageHandler(char* topic, byte* payload, unsigned int length) {
    if (!ENABLE_REMOTE_COMMANDS || strcmp(topic, AWS_IOT_SUBSCRIBE_TOPIC) != 0) return;
    if (length == 0 || length > 256) {
        Serial.println("Rejected command: invalid payload size.");
        return;
    }
    JsonDocument doc;
    const DeserializationError error = deserializeJson(doc, payload, length);
    if (error || !doc["command"].is<const char*>()) {
        Serial.println("Rejected command: expected JSON with a command string.");
        return;
    }
    const char* command = doc["command"];
    if (strcmp(command, "lock") == 0) {
        currentLockState = LOCKED;
    } else if (strcmp(command, "unlock") == 0) {
        currentLockState = UNLOCKED;
    } else {
        Serial.println("Rejected command: use lock or unlock.");
        return;
    }
    updateLockOutputs(true);
    Serial.printf("Cloud command applied: %s\n", lockStatus());
    // Cloud command supersedes unsent requests. Do not publish /data here:
    // that would retrigger the Session 18 rule and create an endless loop.
    statusPending = false;
}

void connectToAWS() {
    if (WiFi.status() != WL_CONNECTED || time(nullptr) < MIN_VALID_TIME) return;
    if (mqttAttempted && millis() - lastMQTTAttempt < RETRY_MS) return;
    mqttAttempted = true;
    Serial.println("Connecting to AWS IoT over TLS...");
    if (client.connect(AWS_IOT_CLIENT_ID)) {
        Serial.println("AWS MQTT connected.");
        if (ENABLE_REMOTE_COMMANDS) {
            // Return value confirms request transmission, not broker approval.
            if (!client.subscribe(AWS_IOT_SUBSCRIBE_TOPIC)) {
                Serial.println("Subscription request failed; retrying later.");
                client.disconnect();
            } else {
                Serial.printf("Subscription requested: %s\n", AWS_IOT_SUBSCRIBE_TOPIC);
            }
        }
    } else {
        Serial.printf("AWS MQTT failed, state=%d; retry in 5 seconds.\n", client.state());
    }
    // Retry interval starts after the potentially blocking TLS/MQTT attempt.
    lastMQTTAttempt = millis();
}

void publishMessage() {
    if (!statusPending || !client.connected()) return;
    if (publishAttempted && millis() - lastPublishAttempt < RETRY_MS) return;
    publishAttempted = true;
    lastPublishAttempt = millis();
    JsonDocument doc;
    doc["status"] = lockStatus();
    char payload[64];
    serializeJson(doc, payload, sizeof(payload));
    if (client.publish(AWS_IOT_PUBLISH_TOPIC, payload, false)) {
        statusPending = false;
        Serial.printf("Published %s: %s\n", AWS_IOT_PUBLISH_TOPIC, payload);
    } else {
        Serial.println("Publish failed; keeping latest status for retry.");
    }
}

void readSensorData() {
    const int reading = digitalRead(BUTTON_PIN);
    const unsigned long now = millis();
    if (reading != previousReading) {
        lastButtonChange = now;
        previousReading = reading;
    }
    if (now - lastButtonChange >= DEBOUNCE_MS && reading != stableButtonState) {
        stableButtonState = reading;
        if (stableButtonState == LOW) {
            currentLockState = currentLockState == LOCKED ? UNLOCKED : LOCKED;
            updateLockOutputs(LOCAL_SERVO_CONTROL);
            statusPending = true;
            publishAttempted = false;
            Serial.printf("Button request: %s (LED %s).\n", lockStatus(),
                          currentLockState == UNLOCKED ? "ON" : "OFF");
            if (!LOCAL_SERVO_CONTROL) {
                Serial.println("Servo waiting for matching AWS command.");
            }
        }
    }
}

void setup() {
    Serial.begin(115200);
    pinMode(LED_PIN, OUTPUT);
    pinMode(BUTTON_PIN, INPUT_PULLUP);
    digitalWrite(LED_PIN, LOW);
    smartLockServo.setPeriodHertz(50);
    smartLockServo.attach(SERVO_PIN, 500, 2400);
    updateLockOutputs(true);
    Serial.println("Hardware initialized: LOCKED, servo 0 degrees, LED OFF.");
    Serial.println(LOCAL_SERVO_CONTROL ? "Button controls servo locally and publishes status."
                                      : "Button publishes request; servo waits for AWS.");
    Serial.println(ENABLE_REMOTE_COMMANDS ? "MQTT remote commands enabled."
                                         : "MQTT remote commands disabled.");
    net.setCACert(AWS_CERT_CA);
    net.setCertificate(AWS_CERT_CRT);
    net.setPrivateKey(AWS_CERT_PRIVATE);
    net.setHandshakeTimeout(10);
    client.setServer(AWS_IOT_ENDPOINT, 8883);
    client.setCallback(messageHandler);
    client.setSocketTimeout(5);
    client.setKeepAlive(30);
    if (!client.setBufferSize(512)) {
        Serial.println("Could not enlarge MQTT buffer; using default.");
    }
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    connectToWiFi();
}

void loop() {
    readSensorData();
    if (WiFi.status() != WL_CONNECTED) {
        if (wifiWasConnected) {
            Serial.println("Wi-Fi lost; keeping latest request for reconnect.");
            net.stop();
            wifiWasConnected = false;
        }
        if (millis() - lastWiFiAttempt >= WIFI_RETRY_MS) connectToWiFi();
        delay(2);
        return;
    }
    if (!wifiWasConnected) {
        wifiWasConnected = true;
        mqttAttempted = false;
        Serial.println("Wi-Fi connected.");
    }
    if (!clockStarted) {
        configTime(0, 0, "pool.ntp.org", "time.nist.gov");
        clockStarted = true;
        lastClockNotice = millis();
        Serial.println("Synchronizing clock before TLS...");
    }
    if (time(nullptr) < MIN_VALID_TIME) {
        if (millis() - lastClockNotice >= WIFI_RETRY_MS) {
            Serial.println("Waiting for network time; check internet access.");
            lastClockNotice = millis();
        }
        delay(2);
        return;
    }
    if (!client.connected()) connectToAWS();
    if (client.connected()) {
        client.loop();
        publishMessage();
    }
    delay(2);
}
