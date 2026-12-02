import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeviceStatus } from '../lib/device-status.mjs';

const at = 1_800_000_000;
const encode = value => Buffer.from(JSON.stringify(value));

test('a fresh device report carries gate, brightness, distance, and alarm state', () => {
  const report = parseDeviceStatus(encode({
    at, status: 'UNLOCKED', gateMode: 'manual', lightMode: 'auto',
    brightness: 75, potBrightness: 75, proximityCm: 2.5, alarm: 'warning',
    gateThreshold: 1, warningThreshold: 2.5,
  }), at * 1000 + 1000);
  assert.equal(report.fresh, true);
  assert.equal(report.status, 'UNLOCKED');
  assert.equal(report.components.gateMode, 'manual');
  assert.equal(report.components.entranceCm, null);
  assert.equal(report.components.proximityCm, 2.5);
  assert.equal(report.components.gateThreshold, 1);
  assert.equal(report.components.warningThreshold, 2.5);
  assert.equal(report.components.brightness, 75);
  assert.equal(report.components.alarm, 'warning');
});

test('stale reports stay stale and malformed reports cannot invent gate state', () => {
  const data = encode({ at, status: 'LOCKED', brightness: 150 });
  assert.equal(parseDeviceStatus(data, at * 1000 + 16000).fresh, true);
  assert.equal(parseDeviceStatus(data, at * 1000 + 30000).fresh, true);
  const stale = parseDeviceStatus(data, at * 1000 + 30001);
  assert.equal(stale.fresh, false);
  assert.equal(stale.components.brightness, null);
  assert.equal(parseDeviceStatus(data, at * 1000 - 5001).status, null);
  assert.equal(parseDeviceStatus(encode(null), at * 1000).status, null);
  assert.equal(parseDeviceStatus(Buffer.from('{'), at * 1000).status, null);
});
