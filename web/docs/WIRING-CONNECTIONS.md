# ESP32 parking system wiring connections

Use this guide for the **classic ESP32 DevKit/WROOM-32** and the physical parking system. It preserves the existing servo, pushbutton, and status LED while adding two ultrasonic sensors, automatic lighting, brightness adjustment, and a proximity buzzer.

This wiring assumes a **bare two-pin photoresistor**, a **B10K linear potentiometer**, and a **small two-pin 5 V active buzzer rated at no more than about 20 mA**. A three-pin buzzer module or four-pin LDR module may require different wiring.

Use GPIO labels printed on the ESP32 board, not physical header position numbers. Disconnect USB and external power before changing connections.

## GPIO reference

| Component | ESP32 GPIO | Connection detail |
| --- | ---: | --- |
| Servo signal | 13 | Servo signal wire |
| Manual gate button | 19 | Button connects GPIO19 to GND when pressed |
| Manual lighting button | 21 | Separate button connects GPIO21 to GND when pressed |
| Existing red status LED | 2 | LED and existing 1 kΩ resistor in series |
| Entrance HC-SR04 TRIG | 18 | Direct signal connection |
| Entrance HC-SR04 ECHO | 23 | Through its 2.2 kΩ / 3.3 kΩ divider |
| Warning HC-SR04 TRIG | 26 | Direct signal connection |
| Warning HC-SR04 ECHO | 33 | Through its separate 2.2 kΩ / 3.3 kΩ divider |
| Bare LDR divider junction | 35 | Analog input, powered from 3.3 V |
| Potentiometer wiper | 34 | Analog input, powered from 3.3 V |
| Additional dimmable lighting LED | 25 | 330 Ω resistor in series |
| Active buzzer driver | 27 | Through 1 kΩ to NPN transistor base |

## 1. Prepare the components

| Component | Quantity | Purpose |
| --- | ---: | --- |
| ESP32 DevKit/WROOM-32 | 1 | Controller |
| Positional servo, such as an SG90 | 1, existing | Barrier movement |
| Pushbutton | 2 total, including the existing one | Separate gate and lighting controls |
| Status LED | 1, existing | Gate status |
| HC-SR04 ultrasonic sensor | 2 | Entrance detection and proximity warning |
| Bare photoresistor/LDR | 1 | Darkness detection |
| B10K linear potentiometer | 1 | Brightness adjustment |
| Additional standard LED | 1 | Dimmable lighting |
| Small two-pin 5 V active buzzer | 1 | Warning sound |
| NPN transistor, such as P2N2222A | 1 | Buzzer switching |
| 1N4007 diode | 1 | Protection across the buzzer |
| Regulated 5 V power supply | 1 | Servo, ultrasonic sensors, and buzzer |
| USB data cable | 1 | ESP32 programming and power |
| Breadboard and jumper wires | As needed | Connections |

Use these resistors, preferably **¼ W**:

| Resistance | Total quantity | Purpose |
| --- | ---: | --- |
| **2.2 kΩ, 1%** | 2 | One upper ECHO divider resistor per ultrasonic sensor |
| **3.3 kΩ, 1%** | 2 | One lower ECHO divider resistor per ultrasonic sensor |
| **10 kΩ** | 2 | One LDR divider resistor and one transistor base pull-down |
| **1 kΩ** | 2, including the existing one | One buzzer base resistor and one status LED resistor |
| **330 Ω** | 1 per added LED | Lighting LED current limiting |

Optional: a **470 µF electrolytic capacitor rated at least 10 V**, placed near the servo power connection to help with brief supply dips. It does not replace an adequately rated supply.

## 2. Set up the power rails

Use three clearly separated rails:

| Rail | Connection |
| --- | --- |
| **3.3 V** | ESP32 `3V3`; supplies the potentiometer and LDR divider |
| **External +5 V** | Supplies the servo, both HC-SR04 sensors, and buzzer |
| **Common GND** | External supply negative connected to ESP32 GND and every component ground |

```text
Computer USB -------------------- ESP32 USB

External +5 V ------------------- Servo power
               +----------------- Ultrasonic sensor 1 VCC
               +----------------- Ultrasonic sensor 2 VCC
               +----------------- Buzzer positive

External GND -------------------- ESP32 GND
               +----------------- Servo ground
               +----------------- Both ultrasonic sensor grounds
               +----------------- Other circuit grounds
```

While powering the ESP32 through USB, **leave external +5 V disconnected from the ESP32's 5 V pin**. Connect the grounds together. Never connect the 5 V rail to the 3.3 V rail.

A regulated **5 V, 2 A supply** is a starting point for one small SG90-class servo and these peripherals. Check the actual servo's operating voltage and stall-current requirements before selecting the supply.

Check whether the breadboard power rails are split in the middle. Add a jumper across a split only when both sections are intended to carry the same voltage or ground.

## 3. Wire ultrasonic sensor 1 for entrance detection

Read the labels printed on the sensor: `VCC`, `TRIG`, `ECHO`, and `GND`.

| Sensor terminal | Connection |
| --- | --- |
| VCC | External +5 V |
| GND | Common GND |
| TRIG | ESP32 GPIO18 |
| ECHO | Divider below, then GPIO23 |

```text
Sensor 1 ECHO ---- 2.2 kΩ ----+---- ESP32 GPIO23
                             |
                           3.3 kΩ
                             |
                            GND
```

The junction between the resistors connects to GPIO23. Connect the 2.2 kΩ resistor between ECHO and that junction; connect the 3.3 kΩ resistor between the junction and GND.

At a 5 V ECHO output, the GPIO junction is approximately:

```text
5 × 3.3 / (2.2 + 3.3) = 3.0 V
```

**Do not connect ECHO directly to the ESP32.** Standard HC-SR04 modules produce 5 V ECHO signals. Their TRIG input can accept the ESP32's 3.3 V signal. See [HC-SR04 electrical guidance](https://www.adafruit.com/product/3942).

## 4. Wire ultrasonic sensor 2 for proximity warning

| Sensor terminal | Connection |
| --- | --- |
| VCC | External +5 V |
| GND | Common GND |
| TRIG | ESP32 GPIO26 |
| ECHO | Its own divider below, then GPIO33 |

```text
Sensor 2 ECHO ---- 2.2 kΩ ----+---- ESP32 GPIO33
                             |
                           3.3 kΩ
                             |
                            GND
```

Each sensor needs a **separate divider**. Do not join the two ECHO signals.

Mount the sensors toward their respective detection areas. The firmware triggers them separately, at least 70 ms apart, to reduce interference.

## 5. Wire the bare photoresistor

Use the bare two-pin LDR and one **10 kΩ resistor**:

```text
ESP32 3V3 ---- LDR ----+---- ESP32 GPIO35
                       |
                     10 kΩ
                       |
                      GND
```

| Connection | Destination |
| --- | --- |
| First LDR leg | ESP32 3V3 |
| Second LDR leg | GPIO35 and one end of the 10 kΩ resistor |
| Other resistor end | GND |

With this arrangement:

- More light generally produces a higher ADC reading.
- More darkness generally produces a lower ADC reading.

The LDR has no polarity, but the order of the LDR and fixed resistor determines whether darkness produces a high or low voltage. Match the arrangement above to the firmware setting:

```cpp
constexpr bool LDR_DARK_IS_HIGH = false;
```

At boot, lighting mode is **Auto**. GPIO25 lighting turns on below **30% relative light** and turns off at **35% or above**. The gap prevents flickering near the threshold. These percentages are not lux; calibrate the threshold in the actual room using the Serial Monitor and website controls.

The potentiometer or website still sets brightness. At **0% brightness**, the LED remains dark even when darkness is detected. Website **On** or **Off** mode overrides automatic switching; select **Auto** to restore LDR control.

If using a module with `VCC/GND/AO/DO`, do not substitute it directly into this bare-LDR divider. A dark-high module, including the Wokwi module, needs its appropriate wiring and `LDR_DARK_IS_HIGH = true`.

## 6. Wire the potentiometer

Use a **B10K linear potentiometer**.

| Potentiometer terminal | Connection |
| --- | --- |
| One outer terminal | ESP32 3V3 |
| Other outer terminal | GND |
| Middle terminal/wiper | ESP32 GPIO34 |

```text
ESP32 3V3 ----- outer terminal
                  [ B10K ]
ESP32 GPIO34 -- middle terminal / wiper
GND ----------- other outer terminal
```

No additional resistor is normally needed. If clockwise rotation decreases the reading and you want it to increase, exchange the two outer connections.

**Do not supply the potentiometer with 5 V.** Its wiper connects to an ESP32 analog input.

The firmware selects brightness in **0%, 25%, 50%, 75%, and 100%** steps. The potentiometer is an input to the ESP32; it does not directly carry LED current.

## 7. Wire the additional dimmable lighting LED

For one standard indicator LED:

```text
ESP32 GPIO25 ---- 330 Ω ---- LED anode (+)
                            LED cathode (-) ---- GND
```

- Anode: usually the longer leg.
- Cathode: usually the shorter leg, beside the flat edge of the LED body.

The firmware uses PWM on GPIO25 for brightness control. For multiple LEDs, give **each LED its own series resistor**. A larger group or LED strip needs a suitable transistor/MOSFET driver and power supply rather than direct GPIO power.

Keep the existing status LED on GPIO2 with its existing **1 kΩ** series resistor:

```text
ESP32 GPIO2 ---- 1 kΩ ---- Status LED anode (+)
                          Status LED cathode (-) ---- GND
```

The resistor may be on either side of an LED as long as it is in series. The status LED follows gate state and is also scaled by master brightness; it stays off while locked.

## 8. Wire the active buzzer through a transistor

For the specified small two-pin 5 V active buzzer:

| Connection | Destination |
| --- | --- |
| Buzzer positive | External +5 V |
| Buzzer negative | NPN transistor collector, C |
| Transistor emitter, E | GND |
| Transistor base, B | GPIO27 through **1 kΩ** |
| Additional **10 kΩ** resistor | Between transistor base and GND |

```text
External +5 V -------- Buzzer (+)
                      Buzzer (-) -------- NPN collector (C)

ESP32 GPIO27 ---- 1 kΩ ----+------------- NPN base (B)
                          |
                        10 kΩ
                          |
                         GND

NPN emitter (E) ------------------------ GND
```

Connect the **1N4007 diode across the buzzer**, in parallel with it:

| Diode terminal | Connection |
| --- | --- |
| **Striped end / cathode** | Buzzer positive / external +5 V |
| **Unstriped end / anode** | Buzzer negative / transistor collector |

The diode is especially relevant for a magnetic buzzer. It is not placed in series with the buzzer.

**Check the transistor's exact pinout before connecting it.** Similar-looking transistors can have different collector/base/emitter arrangements. Use the datasheet for the manufacturer and part actually fitted; see the [onsemi P2N2222A datasheet](https://www.onsemi.com/pdf/datasheet/p2n2222a-d.pdf).

For this active buzzer, the firmware uses GPIO27 as an on/off signal:

```cpp
constexpr bool SIMULATION_MODE = false;
constexpr bool PASSIVE_BUZZER = SIMULATION_MODE;
```

With the current configuration, `PASSIVE_BUZZER` is therefore `false`. The Wokwi piezo is passive and instead uses a tone signal; follow the [Wokwi simulation guide](WOKWI-SIMULATION.md) when simulating.

## 9. Keep the existing servo and button connected

| Existing component | Connection |
| --- | --- |
| Servo signal, usually orange/yellow | GPIO13 |
| Servo power, usually red | Suitable external servo supply |
| Servo ground, usually brown/black | Common GND |
| Button switched terminals | GPIO19 and GND |
| Additional lighting button switched terminals | GPIO21 and GND |
| Status LED | GPIO2, LED, and 1 kΩ resistor in series to GND |

Verify the actual servo pinout rather than relying only on wire colors. Use a positional servo; a continuous-rotation servo will not hold the same 0° and 90° positions.

The existing button uses `INPUT_PULLUP`, so it needs no external pull-up resistor. For a four-leg pushbutton, choose terminals that connect **only when pressed**; some pairs are already internally connected when released.

The new lighting button also uses `INPUT_PULLUP`, so no additional resistor is required:

```text
ESP32 GPIO21 ---- normally-open pushbutton ---- GND
```

Each press toggles GPIO25 lighting into **Manual On** or **Manual Off**, based on
whether lighting is currently enabled. Holding the button does not repeatedly
toggle it. Manual selection overrides the LDR until you send a new lighting mode
from the website/Serial, or restart the ESP32 (which restores Auto). Select
**Auto** in the website lighting panel to return to darkness detection.

The knob or web setting still controls brightness; at 0% the LED remains dark
even in Manual On. This button does not change the gate or its status LED and
works without Wi-Fi/AWS. Light button presses are not published to the legacy
gate `/data` topic or reflected as live telemetry on the website.

If adding the optional servo capacitor:

- Capacitor positive goes to servo +5 V.
- Capacitor negative, normally marked with a stripe, goes to GND.
- Place it close to the servo supply connection.

## 10. Check and test the completed wiring

Before powering up, verify:

- Both HC-SR04 ECHO lines pass through their own voltage dividers.
- GPIO34 and GPIO35 connect only to analog circuits powered from 3.3 V.
- All component grounds and the external supply negative share ESP32 GND.
- The 3.3 V and external 5 V rails are separate.
- External +5 V does not also feed the USB-powered ESP32's 5 V pin in this arrangement.
- The transistor pinout and diode orientation are correct.
- Each LED has its own series resistor.
- Any split breadboard power rails are joined only where intended.
- The servo can move freely without forcing the barrier against a mechanical stop.

For this physical bare-LDR/active-buzzer circuit, use:

```cpp
constexpr bool SIMULATION_MODE = false;
constexpr bool LDR_DARK_IS_HIGH = false;
```

Build and upload the firmware, then open the Serial Monitor at **115200 baud**. Test components individually:

| Test | Expected behavior with boot defaults |
| --- | --- |
| Move an object within 20 cm of the entrance sensor | Servo opens after two nearby readings; gate stays open until manually closed |
| Press the gate button | Gate toggles and switches to Manual mode |
| Press the lighting button on GPIO21 | Lighting toggles Manual On/Off; remains selected when ambient light changes |
| Cover the LDR with brightness above 0% | GPIO25 lighting turns on when relative light falls below the threshold |
| Illuminate the LDR | Lighting turns off after crossing the release threshold |
| Turn the potentiometer while lighting is on | LED brightness changes through the five levels |
| Move an object within 40 cm of the warning sensor | Buzzer beeps; timing speeds up as the object approaches |
| Move the object beyond 40 cm | Automatic buzzer warning stops |

The **updated firmware supports these additional components and all seven website commands**. Local automatic controls work independently of AWS connectivity. Remote settings require the ESP32 to connect to AWS IoT; the website still does not receive live sensor readings or physical position confirmation.

For simulator-specific parts and configuration, use [Wokwi simulation](WOKWI-SIMULATION.md). For remote controls and command examples, use [Component controls](COMPONENT-CONTROLS.md).
