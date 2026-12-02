export class CommandValidationError extends Error {
  constructor(message) { super(message); this.name = 'CommandValidationError'; }
}

export const DISTANCE_MIN_CM = 1;
export const DISTANCE_MAX_CM = 200;
export const DISTANCE_STEP_CM = 0.5;
export const TEST_BUZZER_MS = 5000;
const DEFAULT_DISTANCE_CM = 2.5;

function fail(message) { throw new CommandValidationError(message); }
function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${label} must be an integer from ${min} to ${max}.`);
  return value;
}
function distance(value, label) {
  if (!Number.isFinite(value) || value < DISTANCE_MIN_CM || value > DISTANCE_MAX_CM ||
    !Number.isInteger(value / DISTANCE_STEP_CM)) {
    fail(`${label} must be 1–200 cm in 0.5 cm steps.`);
  }
  return value;
}
function choice(value, options, label) {
  if (!options.includes(value)) fail(`${label} must be ${options.join(', ')}.`);
  return value;
}
function fields(value, allowed) {
  if (Object.keys(value).some(key => !allowed.includes(key))) fail('The command contains unsupported fields.');
}

// Shared by the browser, protected API, and certificate publisher. Only these
// payloads are allowed; clients cannot select a topic or send arbitrary JSON.
export function validateDeviceCommand(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Expected a JSON command object.');
  switch (value.command) {
    case 'lock':
    case 'unlock':
      fields(value, ['command']);
      return { command: value.command };
    case 'set_gate_mode':
      fields(value, ['command', 'mode', 'distanceCm']);
      return { command: value.command, mode: choice(value.mode, ['auto', 'manual'], 'Gate mode'),
        distanceCm: distance(value.distanceCm, 'Entrance detection distance') };
    case 'set_lighting':
      fields(value, ['command', 'mode', 'brightnessSource', 'brightness', 'darkThreshold']);
      return { command: value.command,
        mode: choice(value.mode, ['auto', 'on', 'off'], 'Lighting mode'),
        brightnessSource: choice(value.brightnessSource, ['pot', 'web'], 'Brightness source'),
        brightness: choice(value.brightness, [0, 25, 50, 75, 100], 'Brightness'),
        darkThreshold: integer(value.darkThreshold, 1, 99, 'Darkness threshold') };
    case 'set_warning':
      fields(value, ['command', 'enabled', 'distanceCm']);
      if (typeof value.enabled !== 'boolean') fail('Warning enabled must be true or false.');
      return { command: value.command, enabled: value.enabled,
        distanceCm: distance(value.distanceCm, 'Warning distance') };
    case 'test_buzzer':
      fields(value, ['command', 'durationMs']);
      return { command: value.command, durationMs: integer(value.durationMs, 100, TEST_BUZZER_MS, 'Buzzer test duration') };
    case 'mute_buzzer':
      fields(value, ['command', 'durationMs']);
      return { command: value.command, durationMs: integer(value.durationMs, 1000, 60000, 'Mute duration') };
    default: fail('Unsupported device command.');
  }
}

export function commandLabel(payload) {
  switch (payload.command) {
    case 'lock': return 'Close / lock gate';
    case 'unlock': return 'Open / unlock gate';
    case 'set_gate_mode': return `Gate ${payload.mode} · ${payload.distanceCm} cm`;
    case 'set_lighting': return `Lighting ${payload.mode} · ${payload.brightnessSource === 'pot' ? 'potentiometer' : payload.brightness + '%'}`;
    case 'set_warning': return `Proximity warning ${payload.enabled ? 'on' : 'off'} · ${payload.distanceCm} cm`;
    case 'test_buzzer': return `Test buzzer for ${payload.durationMs / 1000} seconds`;
    case 'mute_buzzer': return `Mute buzzer for ${payload.durationMs / 1000} seconds`;
    default: return 'Device command';
  }
}

export const DEFAULT_GATE = Object.freeze({ mode: 'manual', distanceCm: DEFAULT_DISTANCE_CM });
export const DEFAULT_LIGHTING = Object.freeze({ mode: 'auto', brightnessSource: 'pot', brightness: 50, darkThreshold: 30 });
export const DEFAULT_WARNING = Object.freeze({ enabled: true, distanceCm: DEFAULT_DISTANCE_CM });

export function quantizeBrightness(percent) {
  return Math.round(Math.max(0, Math.min(100, percent)) / 25) * 25;
}

// Preview only: inputs are browser sliders, never presented as live telemetry.
export function simulateComponents({ gate, lighting, warning }, inputs) {
  const entranceDetected = Number.isFinite(inputs.entranceCm) && inputs.entranceCm >= 2 && inputs.entranceCm <= gate.distanceCm;
  const dark = Number.isFinite(inputs.lightPercent) && inputs.lightPercent < lighting.darkThreshold;
  const lightsOn = lighting.mode === 'on' || (lighting.mode === 'auto' && dark);
  const brightness = lighting.brightnessSource === 'pot' ? quantizeBrightness(inputs.potPercent) : lighting.brightness;
  const warningDetected = warning.enabled && Number.isFinite(inputs.warningCm) && inputs.warningCm >= 2 && inputs.warningCm <= warning.distanceCm;
  const beep = !warningDetected ? 'Silent' : inputs.warningCm <= warning.distanceCm / 4 ? 'Rapid beeps'
    : inputs.warningCm <= warning.distanceCm / 2 ? 'Fast beeps' : 'Slow beeps';
  return { entranceDetected, shouldOpen: gate.mode === 'auto' && entranceDetected, dark,
    lightsOn, brightness: lightsOn ? brightness : 0, beep };
}
