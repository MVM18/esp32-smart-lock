import { connect } from 'mqtt';
import { randomUUID } from 'node:crypto';
import { awsEndpoint, loadCredentials } from './aws.mjs';
import { emqxSettings } from './emqx.mjs';
import { STATUS_FRESH_MS } from './lock-state.mjs';
import { DISTANCE_MIN_CM, DISTANCE_MAX_CM } from './device-commands.mjs';

export const DEVICE_STATUS_TOPIC = 'devices/BEC038-capstone-thing-medalla/state';
const STATUS_TIMEOUT_MS = 3200;
const NO_REPORT = { configured: true, status: null, updatedAt: null, fresh: false, components: null };

function bounded(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max ? value : null;
}

function allowed(value, options) {
  return options.includes(value) ? value : null;
}

export function parseDeviceStatus(message, now = Date.now()) {
  if (message.length > 480) return NO_REPORT;
  let state;
  try { state = JSON.parse(message.toString()); }
  catch { return NO_REPORT; }
  const status = allowed(state?.status, ['LOCKED', 'UNLOCKED']);
  const age = now - state?.at * 1000;
  if (!status || !Number.isInteger(state.at) || !Number.isFinite(age) || age < -5000) return NO_REPORT;
  return {
    configured: true, status, fresh: age <= STATUS_FRESH_MS, updatedAt: new Date(state.at * 1000).toISOString(),
    components: {
      gateMode: allowed(state.gateMode, ['auto', 'manual']),
      gateThreshold: bounded(state.gateThreshold, DISTANCE_MIN_CM, DISTANCE_MAX_CM),
      entranceCm: bounded(state.entranceCm, 2, 400),
      proximityCm: bounded(state.proximityCm, 2, 400),
      lightPercent: bounded(state.lightPercent, 0, 100),
      darkThreshold: bounded(state.darkThreshold, 1, 99),
      lightMode: allowed(state.lightMode, ['auto', 'on', 'off']),
      brightnessSource: allowed(state.brightnessSource, ['pot', 'web']),
      brightness: bounded(state.brightness, 0, 100),
      potBrightness: bounded(state.potBrightness, 0, 100),
      warningEnabled: typeof state.warningEnabled === 'boolean' ? state.warningEnabled : null,
      warningThreshold: bounded(state.warningThreshold, DISTANCE_MIN_CM, DISTANCE_MAX_CM),
      alarm: allowed(state.alarm, ['silent', 'warning', 'test', 'muted']),
    },
  };
}

export async function readDeviceStatus(mode, env = process.env) {
  const hostname = mode === 'aws' ? awsEndpoint(env) : emqxSettings(DEVICE_STATUS_TOPIC, env).hostname;
  const credentials = mode === 'aws' ? await loadCredentials(env)
    : { username: env.EMQX_USERNAME, password: env.EMQX_PASSWORD };
  const client = connect({
    protocol: 'mqtts', hostname, servername: hostname, port: 8883,
    ...credentials, minVersion: 'TLSv1.2', rejectUnauthorized: true,
    clientId: `garage-web-status-${randomUUID()}`,
    clean: true, reconnectPeriod: 0, connectTimeout: STATUS_TIMEOUT_MS,
    protocolVersion: mode === 'aws' ? 4 : 5,
  });
  try {
    return await new Promise((resolve, reject) => {
      let reportTimer;
      let settled = false;
      const timer = setTimeout(() => finish(new Error('Status connection timed out')), STATUS_TIMEOUT_MS);
      function finish(error, report) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(reportTimer);
        if (error) reject(error);
        else resolve(report);
      }
      client.on('error', finish);
      client.once('close', () => finish(new Error('Status connection closed')));
      client.on('message', (topic, message) => {
        if (topic === DEVICE_STATUS_TOPIC) finish(null, parseDeviceStatus(message));
      });
      client.once('connect', () => {
        client.subscribe(DEVICE_STATUS_TOPIC, { qos: 0 }, (error, granted) => {
          if (settled) return;
          if (error || granted?.[0]?.qos !== 0) {
            finish(new Error('Status subscription rejected'));
            return;
          }
          reportTimer = setTimeout(() => finish(null, NO_REPORT), 850);
        });
      });
    });
  } finally {
    client.end(true);
  }
}
