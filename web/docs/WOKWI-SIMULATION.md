# Simulate the parking components in Wokwi

The updated `diagram.json` includes two HC-SR04 sensors, their ECHO dividers,
an LDR module, a potentiometer, a yellow lighting LED, a passive piezo buzzer,
and the existing servo/gate button/red status LED. A yellow pushbutton on GPIO21
adds manual lighting On/Off control. The updated firmware accepts all
seven website command types. Settings reset on reboot; no persistent storage
or website telemetry has been added.

## Build and launch

1. Leave `SIMULATION_MODE = true` near the top of `src/main.cpp`.
   This selects Wokwi-GUEST Wi-Fi automatically and the simulated passive buzzer.
   Also set `LDR_DARK_IS_HIGH = true` for the four-pin Wokwi light module.
   The current physical bare-LDR configuration uses `false` instead.
   Your private `src/secrets.h` stays unchanged.
2. In PlatformIO, Build the **esp32dev** environment. Or from `codebase` run:

```powershell
& "$env:USERPROFILE/.platformio/penv/Scripts/pio.exe" run -e esp32dev
```

3. In VS Code's Command Palette, select **Wokwi: Start Simulator**. `wokwi.toml`
   already points to `.pio/build/esp32dev/firmware.bin` and its ELF file.
4. Watch the Serial Monitor at 115200 baud. Local controls work even while
   Wi-Fi/AWS retries: networking runs in its own task, and ultrasonic ECHO
   measurement uses interrupts rather than blocking `pulseIn()` calls.
5. Stop the physical ESP32 if it shares the simulator's MQTT client ID.

## Local sensor demonstration

Boot defaults: gate **AUTO**, entrance distance **20 cm**, lighting **AUTO**,
darkness threshold **30%**, brightness source **POT**, warning enabled at **40 cm**.
The gate starts closed. The website's initial forms are drafts, not these
device-reported settings.

| Try | Expected result |
| --- | --- |
| Click entrance sensor and reduce distance from 100 to 15 cm | After two valid nearby samples, servo opens to 90 degrees |
| Move the entrance distance back above 20 cm | Gate stays open; there is no automatic close |
| Press the physical green button | Gate toggles and switches to MANUAL mode |
| Press the yellow lighting button | GPIO25 lighting toggles Manual On/Off without moving the gate |
| Click the LDR module and reduce illumination to about 1 lux | Light level drops; yellow lighting LED turns on |
| Increase illumination to about 1000 lux | Yellow lighting LED turns off after filtering/hysteresis |
| While lighting is on, turn the potentiometer | Brightness steps through 0/25/50/75/100% |
| Click proximity sensor and try 30, 15, then 5 cm | Slow, faster, then rapid beeps |
| Move proximity beyond 40 cm | Buzzer becomes silent |

Both LEDs use the selected master brightness. The red status LED remains off
while locked, and is scaled by master brightness while unlocked. At 0% even
the unlocked red status LED is dark. The yellow LED additionally follows the
lighting Auto/On/Off mode. Leave the knob above 0% when testing the LDR.

The ultrasonic sensors alternate at least 70 ms apart. Invalid, timed-out, or
stale readings are not treated as nearby objects. Serial prints both distances,
light percentage, gate mode, brightness source, and buzzer state every two
seconds. `-1 cm` means no valid recent reading.

The yellow lighting button is debounced and toggles only once per press. It
selects Manual On/Off, overriding the LDR. Brightness still comes from the
potentiometer or website, so keep it above 0% to see the LED. To restore Auto
lighting with potentiometer brightness, send this through Serial or choose
Auto and Potentiometer in the website and apply:

```json
{"command":"set_lighting","mode":"auto","brightnessSource":"pot","brightness":50,"darkThreshold":30}
```

For physical wiring, connect a separate normally-open button between GPIO21
and GND. `INPUT_PULLUP` supplies the pull-up; no external resistor is needed.

## Change settings without AWS

The firmware accepts the website's JSON command contract over Serial too.
Paste one command per line and send a newline. This is useful when AWS is not
connected. For example, after using the physical button, re-enable automatic
opening with:

```json
{"command":"set_gate_mode","mode":"auto","distanceCm":20}
```

Force lights on at 75% without using the knob:

```json
{"command":"set_lighting","mode":"on","brightnessSource":"web","brightness":75,"darkThreshold":30}
```

Other examples:

```json
{"command":"lock"}
{"command":"unlock"}
{"command":"set_warning","enabled":true,"distanceCm":40}
{"command":"test_buzzer","durationMs":1000}
{"command":"mute_buzzer","durationMs":30000}
```

Manual lock/unlock selects MANUAL mode. Buzzer test lasts one second and clears
mute. Mute cancels test and pauses the automatic warning for 30 seconds. These
timers do not block the rest of the hardware loop.

## Control the simulator from the website

Run the updated local website with `CONTROL_MODE=aws`, not `demo`. Demo mode
only changes browser previews. Wait for **AWS MQTT connected** and the topic
subscription request in Wokwi, then send settings from the website panels.

The MQTT command topic and existing certificate policy remain unchanged:

```text
devices/BEC038-capstone-thing-medalla/commands
```

The Serial Monitor shows each accepted command and applied setting. The website
still cannot display live device readings or acknowledgements. Its live cards
show submitted requests, not measured state.

To prevent a loop with your existing Session 18 rule, firmware publishes `/data`
only for physical button events. It does not publish an initial boot state,
automatic sensor changes, or replies to cloud commands on that topic. Serial
settings also do not publish `/data`. This keeps echoed cloud messages from
immediately switching the boot AUTO gate to MANUAL.

## Moving to physical hardware

### Watchdog reset while connecting to AWS

If an older binary prints `task_wdt`, `IDLE0`, and `CPU 0: aws-network` during
TLS connection, the network worker is starving the core-0 idle task. A delay
after `serviceNetwork()` does not help while TLS is still inside a long crypto
operation. The corrected worker runs at `tskIDLE_PRIORITY` so FreeRTOS can
time-slice it with IDLE0. The watchdog remains enabled, and hardware work stays
on the Arduino loop task. No certificate or wiring change is needed for this
specific watchdog error.

Build again and stop/restart Wokwi. Confirm these new startup messages:

```text
Parking firmware: idle-sharing TLS worker v2 (extended handshake).
AWS network worker: core 0, priority 0 (idle-sharing).
```

Then wait for AWS connection or a normal retry message while local sensor logs
continue. A compiled binary is not proof of a successful simulator TLS session;
check that the simulator no longer resets and reports `AWS MQTT connected.`

If resets stop but `start_ssl_client: -1` / MQTT state `-2` appears, the TLS
transport did not connect. A 10-second handshake budget was too restrictive for
the simulated, idle-sharing worker. Version 2 restores the library's 120-second
TLS handshake budget in simulation (15 seconds on hardware) and allows 15
seconds for the MQTT response in simulation. Local controls continue while the
network task waits. Allow an attempt to finish rather than restarting Wokwi
after a few seconds. `-2` means the underlying connection failed; it does not
by itself identify a certificate/policy problem. Logs now show attempt duration
and the underlying TLS error code to diagnose a remaining failure.

### Physical configuration

Set `SIMULATION_MODE = false` before uploading to physical hardware. This uses
the Wi-Fi credentials in `src/secrets.h` and switches GPIO27 to an active-buzzer
on/off signal. LDR polarity is configured separately from simulation mode.

- Wokwi uses a passive piezo directly on GPIO27. The physical active buzzer
  needs the transistor/diode driver described in the wiring guide.
- Wokwi's LDR module has its own divider and AO rises in darkness. The earlier
  bare LDR circuit has the opposite polarity. If you use a physical dark-high
  LDR module, set `LDR_DARK_IS_HIGH = true` explicitly.
- For the bare LDR, wire 3V3 -> LDR -> GPIO35 junction -> 10 kOhm -> GND and
  leave `LDR_DARK_IS_HIGH = false`. At boot, lighting mode is AUTO: GPIO25
  switches on below 30% relative light and off at 35% or above. Keep master
  brightness above 0%; a 0% knob/web setting deliberately keeps the LED dark.
  Cover the LDR and check the serial ambient-light/ADC values. If light does
  not fall below the threshold, calibrate the threshold in the website's
  lighting controls. Website On/Off modes intentionally override automatic
  switching; choose Auto to restore it.
- Both HC-SR04 ECHO dividers are included: 2.2 kOhm from ECHO to the GPIO junction,
  then 3.3 kOhm from that junction to GND. Keep them on real hardware.
- The simulation powers the servo from the board's 5V pin. Use a suitable
  external servo supply and common ground for the physical circuit.
- Servo uses LEDC timer 0, LEDs timer 1, and the passive buzzer timer 2. Avoid
  adding uncoordinated `tone()`/`analogWrite()` calls that could change those timers.

Reference parts: [HC-SR04](https://docs.wokwi.com/parts/wokwi-hc-sr04),
[LDR module](https://docs.wokwi.com/parts/wokwi-photoresistor-sensor),
[potentiometer](https://docs.wokwi.com/parts/wokwi-potentiometer),
[passive buzzer](https://docs.wokwi.com/parts/wokwi-buzzer).
