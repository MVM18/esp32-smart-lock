# Additional component controls

The website now includes controls for the entrance HC-SR04/servo, LDR-controlled
lighting, potentiometer/web brightness selection, and HC-SR04 proximity buzzer.
These use the existing certificate-authenticated AWS command topic and login.

## Important: firmware compatibility

The updated `src/main.cpp` supports all seven command types below. Build and run
the updated binary using the [Wokwi simulation guide](WOKWI-SIMULATION.md). An
older binary will still reject the new commands as unsupported. AWS acceptance
is not device confirmation; use the simulator and Serial Monitor to verify.
Device reporting to the website is not implemented yet.

All new controls are drafts until you click their send/apply button. Live mode
shows the last successful request time, not the hardware's current settings.
Initial form values are suggested defaults, not settings read from the device.
Reloading or signing out clears browser request history and drafts.

## Try locally without hardware

1. In `web/.env.local`, temporarily set `CONTROL_MODE=demo`.
2. Restart `npm.cmd run dev` from `web` and open its printed local URL.
3. Scroll to Parking & Lighting. No credentials or AWS calls are required.
4. Set the gate to Automatic with a 20 cm threshold, then Apply to preview.
   Move the entrance slider below 20 cm: the simulated gate opens and stays
   open after the object moves away. A manual lock request returns it to Manual.
5. Apply Auto lighting with Potentiometer brightness. Move ambient light below
   the threshold, then move the knob slider through its brightness steps.
6. Select Website brightness and 75%, then apply. The knob no longer overrides
   the brightness. Lighting Off always produces 0%, regardless of the source.
7. Enable the warning at 40 cm, apply, and reduce proximity distance. The visual
   warning changes from slow to fast to rapid beeps. Test simulates a five-second
   pulse; Mute pauses the preview for 30 seconds. The browser makes no sound.
8. Restore `CONTROL_MODE=aws` and restart when ready to test hardware commands.

Live mode displays the latest ESP32 report when the broker permissions for
`/state` are configured. A missing distance means the ESP32 has no valid recent
echo for that sensor.

## Command contract for the firmware update

Topic: `devices/BEC038-capstone-thing-medalla/commands`.
Endpoint: authenticated, same-origin `POST /api/lock` with a JSON body.
The topic is selected by the server, never by the browser. Commands use exact
lowercase names. The canonical payload is returned as `payload` in the API's
acceptance response, alongside `command`, `mode`, `acceptedAt`, and
`confirmed: false`. This preserves existing lock/unlock response fields.

### Manual barrier

```json
{"command":"unlock"}
```

```json
{"command":"lock"}
```

Keep both existing commands. For the new firmware, manual commands should switch
the gate to Manual mode so automatic detection does not immediately override
the requested position. The physical button should follow that same priority.

### Automatic entrance detection

```json
{"command":"set_gate_mode","mode":"auto","distanceCm":20}
```

- `mode`: `auto` or `manual`.
- `distanceCm`: 1–200 cm in 0.5 cm steps. Default is 2.5 cm.
- The HC-SR04 measures from 2 cm. A lower threshold cannot trigger from a valid reading. [HC-SR04 datasheet](https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf)
- In Auto, two valid nearby readings open the gate. Every opening starts a
  10-second close timer. When it expires, a nearby object detected by the
  entrance sensor keeps the gate open until the reading clears.
- The sensor detects objects by distance, not specifically cars.

### Lighting and brightness

```json
{"command":"set_lighting","mode":"auto","brightnessSource":"web","brightness":75,"darkThreshold":30}
```

All fields are required and are applied together:

| Field | Allowed values |
| --- | --- |
| `mode` | `auto`, `on`, `off` |
| `brightnessSource` | `pot`, `web` |
| `brightness` | Numeric 0, 25, 50, 75, or 100 |
| `darkThreshold` | Integer 1–99 percent relative light level |

Use a calibrated relative light level where 0% means darkest and 100% brightest;
this is not a lux measurement. Auto enables lighting below the threshold; Off
forces 0% output. Pot mode quantizes knob position to the nearest 25% step;
Web mode uses `brightness`. Store the website brightness while Pot is selected
so switching sources is predictable. Implement filtering/hysteresis in firmware
to prevent LDR or knob noise from producing flicker. Apply brightness to the
intended controllable LEDs while preserving the status indicator's on/off meaning.

### Proximity warning

```json
{"command":"set_warning","enabled":true,"distanceCm":40}
```

- `enabled` must be a JSON boolean, not a string.
- `distanceCm`: 1–200 cm in 0.5 cm steps. Default is 2.5 cm.
- Inside the threshold: slow beeps. At half the threshold: fast beeps. At one
  quarter: rapid beeps. Outside it, or with an invalid reading: no detection.
  Handle invalid sensor readings separately as a fault/unavailable condition.

```json
{"command":"test_buzzer","durationMs":5000}
```

The Test buzzer button runs for 5 seconds. The command accepts 100–5000 ms.
It can run with automatic warning disabled and clears an active mute.

```json
{"command":"mute_buzzer","durationMs":30000}
```

Mute duration: integer 1000–60000 ms. Mute cancels an active test and pauses the
automatic warning. After expiry, warning resumes only if enabled and the sensor
still detects an object. Use nonblocking firmware timers for these actions.

## Validation and persistence

The browser, API, and certificate publisher share strict command validation.
Unsupported commands, extra fields, out-of-range numbers, stringified booleans,
and arbitrary topic overrides are rejected. All supported payloads remain below
the current firmware's 256-byte command limit. Keep the same topic policy.

The broker keeps the latest retained ESP32 report at
`devices/BEC038-capstone-thing-medalla/state`. Authenticated `GET /api/lock`
reads that exact topic. The dashboard polls about every two seconds and treats
reports older than 30 seconds as stale. The gate shows its last reported
position when a fresh update is unavailable. Draft settings are local to the browser.

## Verification

`npm.cmd test` checks the command schema, certificate transport, brightness-source
behavior, darkness gating, detection thresholds, and warning patterns.
`npm.cmd run build` validates the Next.js build. Use Demo mode to inspect the
controls before deploying the website or testing the updated firmware.
