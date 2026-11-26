import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { publishCommand, loadCredentials, reportedState, IoTConfigurationError, IoTPublishError } from '../lib/aws.mjs';

const topic = 'devices/BEC038-capstone-thing-medalla/commands';
const env = { AWS_IOT_ENDPOINT: 'example-ats.iot.ap-southeast-1.amazonaws.com' };
const credentials = async () => ({ cert: 'test-certificate', key: 'test-private-key' });

function transport(statusCode = 200, failure = false) {
  const calls = [];
  const request = (options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.end = payload => {
      calls.push({ options, payload });
      queueMicrotask(() => {
        if (failure) return outgoing.emit('error', new Error('sensitive diagnostic'));
        const response = new EventEmitter();
        response.statusCode = statusCode;
        response.resume = () => queueMicrotask(() => response.emit('end'));
        callback(response);
      });
    };
    return outgoing;
  };
  return { calls, request };
}

test('certificate HTTPS publish uses exact payload, encoded topic and verified TLS without IAM', async () => {
  const stub = transport();
  await publishCommand(topic, 'unlock', { env, credentials, request: stub.request });
  assert.equal(stub.calls.length, 1);
  const { options, payload } = stub.calls[0];
  assert.equal(options.method, 'POST');
  assert.equal(options.port, 8443);
  assert.equal(options.path, '/topics/devices%2FBEC038-capstone-thing-medalla%2Fcommands?qos=0&retain=false');
  assert.equal(options.cert, 'test-certificate');
  assert.equal(options.key, 'test-private-key');
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.servername, env.AWS_IOT_ENDPOINT);
  assert.equal(options.headers['Content-Length'], payload.length);
  assert.deepEqual(JSON.parse(payload), { command: 'unlock' });
  assert.equal(options.headers.Authorization, undefined);
  assert.equal(options.ALPNProtocols, undefined);
});

test('port 443 requests use the AWS certificate HTTPS ALPN protocol', async () => {
  const stub = transport();
  await publishCommand(topic, 'lock', { env: { ...env, AWS_IOT_HTTPS_PORT: '443' }, credentials, request: stub.request });
  assert.deepEqual(stub.calls[0].options.ALPNProtocols, ['x-amzn-http-ca']);
});

test('AWS policy rejection is actionable and does not trigger a retry', async () => {
  const stub = transport(403);
  await assert.rejects(publishCommand(topic, 'lock', { env, credentials, request: stub.request }), error => error instanceof IoTPublishError && error.message.includes('iot:Publish'));
  assert.equal(stub.calls.length, 1);
});

test('transport failure hides raw diagnostics and reports uncertain delivery', async () => {
  const stub = transport(200, true);
  await assert.rejects(publishCommand(topic, 'lock', { env, credentials, request: stub.request }), error => error instanceof IoTPublishError && !error.message.includes('sensitive diagnostic') && error.message.includes('uncertain'));
  assert.equal(stub.calls.length, 1);
});

test('invalid endpoint, port, topic and command fail before any credentials or network request', async () => {
  const never = () => { throw new Error('Must not run'); };
  for (const [settings, destination, command] of [
    [{ AWS_IOT_ENDPOINT: 'https://invalid.example' }, topic, 'lock'],
    [{ ...env, AWS_IOT_HTTPS_PORT: '8883' }, topic, 'lock'],
    [env, 'devices/#', 'lock'],
    [env, topic, 'toggle'],
  ]) {
    await assert.rejects(publishCommand(destination, command, { env: settings, credentials: never, request: never }), IoTConfigurationError);
  }
});

test('missing and malformed credentials produce safe errors', async () => {
  await assert.rejects(loadCredentials({}), /Set AWS_IOT_CERT_PATH/);
  await assert.rejects(loadCredentials({ AWS_IOT_CERT_PATH: 'nonexistent-test-certificate.pem' }), /Cannot read AWS_IOT_CERT_PATH/);
  await assert.rejects(loadCredentials({ AWS_IOT_CERT_PEM: 'private-placeholder', AWS_IOT_KEY_PEM: 'secret-placeholder' }), error => error instanceof IoTConfigurationError && !error.message.includes('secret-placeholder'));
});

test('status remains explicitly unverified with certificate publishing', () => {
  assert.deepEqual(reportedState(), { configured: false, status: null, updatedAt: null, fresh: false });
});
