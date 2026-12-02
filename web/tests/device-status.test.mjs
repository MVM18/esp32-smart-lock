import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeviceStatus } from '../lib/device-status.mjs';

const at = 1_800_000_000;
const encode = value => Buffer.from(JSON.stringify(value));

test('a fresh device report carries gate, brightness, distance, and alarm state', () => {
  const report = parseDeviceStatus(encode({
    at, status: 'UNLOCKED', gateMode: 'manual', lightMode: 'auto',
    brightness: 75, potBrightness: 75, proximityCm: 20, alarm: 'warning',
  }), at * 1000 + 1000);
  assert.equal(report.fresh, true);
  assert.equal(report.status, 'UNLOCKED');
  assert.equal(report.components.gateMode, 'manual');
  assert.equal(report.components.entranceCm, null);
  assert.equal(report.components.proximityCm, 20);
  assert.equal(report.components.brightness, 75);
  assert.equal(report.components.alarm, 'warning');
});

test('stale reports stay stale and malformed reports cannot invent gate state', () => {
  const data = encode({ at, status: 'LOCKED', brightness: 150 });
  const stale = parseDeviceStatus(data, at * 1000 + 15001);
  assert.equal(stale.fresh, false);
  assert.equal(stale.components.brightness, null);
  assert.equal(parseDeviceStatus(data, at * 1000 - 5001).status, null);
  assert.equal(parseDeviceStatus(encode(null), at * 1000).status, null);
  assert.equal(parseDeviceStatus(Buffer.from('{'), at * 1000).status, null);
});
