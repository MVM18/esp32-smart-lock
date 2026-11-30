import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { rootCertificates } from 'node:tls';
import { publishCommand, loadCredentials, reportedState, describeConnection, IoTConfigurationError, IoTPublishError } from '../lib/aws.mjs';

const topic = 'devices/BEC038-capstone-thing-medalla/commands';
const env = { AWS_IOT_ENDPOINT: 'example-ats.iot.ap-southeast-1.amazonaws.com' };
const credentials = async () => ({ cert: 'test-certificate', key: 'test-private-key' });

function transport(statusCode = 200, failure = false, headers = {}) {
  const calls = [];
  const request = (options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.end = payload => {
      calls.push({ options, payload });
      queueMicrotask(() => {
        if (failure) return outgoing.emit('error', new Error('sensitive diagnostic'));
        const response = new EventEmitter();
        response.statusCode = statusCode;
        response.headers = headers;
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

test('certificate publisher preserves validated additional-component settings', async () => {
  const stub = transport();
  const command = { command: 'set_lighting', mode: 'auto', brightnessSource: 'web', brightness: 75, darkThreshold: 30 };
  await publishCommand(topic, command, { env, credentials, request: stub.request });
  assert.deepEqual(JSON.parse(stub.calls[0].payload), command);
  assert.equal(stub.calls.length, 1);
});

test('copied environment values with trailing newlines publish to the original command topic', async () => {
  const stub = transport();
  await publishCommand(topic + '\n', 'lock', {
    env: { ...env, AWS_IOT_ENDPOINT: env.AWS_IOT_ENDPOINT + '\r\n' },
    credentials, request: stub.request,
  });
  assert.equal(stub.calls[0].options.hostname, env.AWS_IOT_ENDPOINT);
  assert.equal(stub.calls[0].options.path, '/topics/devices%2FBEC038-capstone-thing-medalla%2Fcommands?qos=0&retain=false');
  assert.equal(stub.calls[0].options.path.includes('%0A'), false);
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
    [env, 'devices/command\n/invalid', 'lock'],
    [env, ' \r\n ', 'lock'],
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

test('404 diagnostics preserve request identity without including arbitrary headers or raw response data', async () => {
  const stub = transport(404, false, {
    'x-amzn-requestid': 'request-123', 'x-amzn-errortype': 'NotFoundException',
    'content-type': 'application/json', 'set-cookie': 'secret-cookie',
  });
  await assert.rejects(publishCommand(topic, 'lock', { env, credentials, request: stub.request }), error => {
    assert.equal(error.diagnostics.status, 404);
    assert.equal(error.diagnostics.endpoint, env.AWS_IOT_ENDPOINT);
    assert.equal(error.diagnostics.requestId, 'request-123');
    assert.equal(error.diagnostics.errorType, 'NotFoundException');
    assert.equal(JSON.stringify(error.diagnostics).includes('secret-cookie'), false);
    return true;
  });
});

test('read-only connection description exposes only public certificate identity and request configuration', () => {
  // Public Node trust-store certificate; no test or real private key is needed.
  const data = describeConnection(topic, {
    ...env, AWS_IOT_CERT_PEM: rootCertificates[0],
    AWS_IOT_KEY_PEM: 'private-key-value', CONTROL_PASSWORD: 'password-value',
    SESSION_SECRET: 'session-secret-value',
  }, rootCertificates[0]);
  assert.equal(data.credentialSource, 'inline PEM');
  assert.match(data.certificate.fingerprint256, /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/);
  const serialized = JSON.stringify(data);
  for (const secret of ['private-key-value', 'password-value', 'session-secret-value', 'BEGIN CERTIFICATE']) {
    assert.equal(serialized.includes(secret), false);
  }
});
