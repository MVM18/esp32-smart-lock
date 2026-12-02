import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDeviceCommand, CommandValidationError, DEFAULT_GATE, DEFAULT_LIGHTING, DEFAULT_WARNING, simulateComponents, quantizeBrightness } from '../lib/device-commands.mjs';

const lighting = { command: 'set_lighting', ...DEFAULT_LIGHTING };
const valid = [
  { command: 'lock' }, { command: 'unlock' },
  { command: 'set_gate_mode', mode: 'auto', distanceCm: 2.5 },
  lighting,
  { command: 'set_warning', enabled: true, distanceCm: 2.5 },
  { command: 'test_buzzer', durationMs: 1000 },
  { command: 'test_buzzer', durationMs: 5000 },
  { command: 'set_gate_mode', mode: 'auto', distanceCm: 1 },
  { command: 'set_warning', enabled: true, distanceCm: 200 },
  { command: 'mute_buzzer', durationMs: 30000 },
];

test('all component commands retain their typed settings and fit the firmware payload limit', () => {
  for (const command of valid) {
    const result = validateDeviceCommand(command);
    assert.deepEqual(result, command);
    assert.notEqual(result, command);
    assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 256);
  }
});

test('invalid commands, unsolicited fields, and unsafe settings are rejected', () => {
  for (const command of [null, [], 'unlock', { command: 'reboot' },
    { command: 'unlock', topic: 'another/device' },
    { command: 'set_gate_mode', mode: 'auto', distanceCm: 0 },
    { command: 'set_gate_mode', mode: 'auto', distanceCm: 2.25 },
    { command: 'set_gate_mode', mode: 'auto', distanceCm: 201 },
    { command: 'set_gate_mode', mode: 'auto', distanceCm: '20' },
    { command: 'set_gate_mode', mode: 'other', distanceCm: 20 },
    { ...lighting, mode: 'dim' }, { ...lighting, brightnessSource: 'sensor' },
    { ...lighting, brightness: 26 }, { ...lighting, brightness: '50' },
    { ...lighting, darkThreshold: 100 },
    { command: 'set_warning', enabled: 'false', distanceCm: 40 },
    { command: 'test_buzzer', durationMs: 5001 },
    { command: 'mute_buzzer', durationMs: -1 },
  ]) assert.throws(() => validateDeviceCommand(command), CommandValidationError);
});

const settings = { gate: { ...DEFAULT_GATE, mode: 'auto' }, lighting: { ...DEFAULT_LIGHTING }, warning: { ...DEFAULT_WARNING } };
const inputs = { entranceCm: 100, warningCm: 100, lightPercent: 70, potPercent: 50 };

test('entrance simulation only requests opening for a valid nearby object in Auto mode', () => {
  assert.equal(simulateComponents(settings, { ...inputs, entranceCm: 2.5 }).shouldOpen, true);
  assert.equal(simulateComponents(settings, inputs).shouldOpen, false);
  assert.equal(simulateComponents({ ...settings, gate: DEFAULT_GATE }, { ...inputs, entranceCm: 2 }).shouldOpen, false);
  for (const invalid of [null, undefined, 0, 1, -1, NaN]) {
    assert.equal(simulateComponents(settings, { ...inputs, entranceCm: invalid }).shouldOpen, false);
  }
});

test('lighting preview combines darkness mode with the selected brightness source', () => {
  assert.equal(simulateComponents(settings, inputs).brightness, 0);
  assert.equal(simulateComponents(settings, { ...inputs, lightPercent: 10 }).brightness, 50);
  assert.equal(simulateComponents(settings, { ...inputs, lightPercent: 10, potPercent: 80 }).brightness, 75);
  const web = { ...settings, lighting: { ...DEFAULT_LIGHTING, brightnessSource: 'web', brightness: 25, mode: 'on' } };
  assert.equal(simulateComponents(web, { ...inputs, potPercent: 100 }).brightness, 25);
  assert.equal(simulateComponents({ ...web, lighting: { ...web.lighting, mode: 'off' } }, { ...inputs, lightPercent: 0 }).brightness, 0);
});

test('potentiometer preview reaches each of the five brightness steps', () => {
  assert.deepEqual([0, 25, 50, 75, 100].map(quantizeBrightness), [0, 25, 50, 75, 100]);
  assert.equal(quantizeBrightness(-10), 0);
  assert.equal(quantizeBrightness(110), 100);
});

test('warning preview accelerates within its threshold and respects disabled/invalid input', () => {
  assert.equal(simulateComponents(settings, { ...inputs, warningCm: 2.5 }).beep, 'Slow beeps');
  assert.equal(simulateComponents(settings, { ...inputs, warningCm: 3 }).beep, 'Silent');
  const widerWarning = { ...settings, warning: { ...DEFAULT_WARNING, distanceCm: 40 } };
  for (const [distance, expected] of [[100, 'Silent'], [30, 'Slow beeps'], [15, 'Fast beeps'], [5, 'Rapid beeps'], [null, 'Silent']]) {
    assert.equal(simulateComponents(widerWarning, { ...inputs, warningCm: distance }).beep, expected);
  }
  assert.equal(simulateComponents({ ...settings, warning: { ...DEFAULT_WARNING, enabled: false } }, { ...inputs, warningCm: 5 }).beep, 'Silent');
});
