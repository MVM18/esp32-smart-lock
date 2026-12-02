import https from 'node:https';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createSecureContext } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { validateDeviceCommand, CommandValidationError } from './device-commands.mjs';

export class IoTConfigurationError extends Error {
  constructor(message) { super(message); this.name = 'IoTConfigurationError'; }
}

export class IoTPublishError extends Error {
  constructor(message, diagnostics) { super(message); this.name = 'IoTPublishError'; this.diagnostics = diagnostics; }
}

async function pem(inlineName, pathName, env) {
  if (env[inlineName]?.trim()) return env[inlineName].replace(/\\n/g, '\n').trim();
  if (!env[pathName]?.trim()) throw new IoTConfigurationError(`Set ${pathName} or ${inlineName} on the server.`);
  // Local credential files are read at runtime, never bundled into deployments.
  // Vercel uses inline PEM environment variables instead of these local paths.
  try { return await readFile(resolve(/*turbopackIgnore: true*/ process.cwd(), env[pathName]), 'utf8'); }
  catch { throw new IoTConfigurationError(`Cannot read ${pathName}. Check the file path relative to the web folder.`); }
}

export async function loadCredentials(env = process.env) {
  const cert = await pem('AWS_IOT_CERT_PEM', 'AWS_IOT_CERT_PATH', env);
  const key = await pem('AWS_IOT_KEY_PEM', 'AWS_IOT_KEY_PATH', env);
  try {
    // Parse PEMs and check the key pair before making a network request.
    // Never return OpenSSL's raw error, which can contain sensitive input.
    createSecureContext({ cert, key, minVersion: 'TLSv1.2' });
  } catch {
    throw new IoTConfigurationError('The IoT certificate/private key could not be loaded. Use matching, unencrypted PEM files.');
  }
  return { cert, key };
}

export function awsEndpoint(env = process.env) {
  const endpoint = (env.AWS_IOT_ENDPOINT || '').trim();
  if (!/^[a-zA-Z0-9.-]+\.iot\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(endpoint) || endpoint.startsWith('YOUR_')) {
    throw new IoTConfigurationError('Set AWS_IOT_ENDPOINT to your AWS IoT device data endpoint hostname, without https:// or a port.');
  }
  return endpoint;
}

function connectionSettings(topic, env) {
  const endpoint = awsEndpoint(env);
  const port = Number(env.AWS_IOT_HTTPS_PORT || 8443);
  if (![443, 8443].includes(port)) throw new IoTConfigurationError('AWS_IOT_HTTPS_PORT must be 443 or 8443.');
  const cleanTopic = typeof topic === 'string' ? topic.trim() : '';
  if (!cleanTopic || /[+#\u0000-\u001f\u007f]/.test(cleanTopic)) {
    throw new IoTConfigurationError('Use a concrete AWS_COMMAND_TOPIC without MQTT wildcards or control characters.');
  }
  return { endpoint, port, topic: cleanTopic, path: `/topics/${encodeURIComponent(cleanTopic)}?qos=0&retain=false` };
}

// Only allow public certificate identity and request configuration in diagnostics.
// Never expose the private key, PEM text, passwords, cookies, or environment dump.
export function describeConnection(topic, env, cert) {
  const settings = connectionSettings(topic, env);
  const certificate = new X509Certificate(cert);
  return {
    diagnosticVersion: 'certificate-https-v1',
    endpoint: settings.endpoint, port: settings.port, topic: settings.topic,
    method: 'POST', path: settings.path,
    alpn: settings.port === 443 ? 'x-amzn-http-ca' : null,
    credentialSource: env.AWS_IOT_CERT_PEM?.trim() ? 'inline PEM' : 'local file',
    certificate: {
      fingerprint256: certificate.fingerprint256,
      validFrom: certificate.validFrom, validTo: certificate.validTo,
    },
  };
}

export async function connectionDiagnostics(env = process.env) {
  const topic = env.AWS_COMMAND_TOPIC || 'devices/BEC038-capstone-thing-medalla/commands';
  connectionSettings(topic, env);
  const { cert } = await loadCredentials(env);
  return {
    ...describeConnection(topic, env, cert),
    nodeVersion: process.version,
    deployment: env.VERCEL_URL || 'local',
  };
}

// Dependency arguments are used by transport tests, never accepted from the browser.
export async function publishCommand(topic, command, {
  env = process.env, request = https.request, credentials = loadCredentials,
} = {}) {
  const { endpoint, port, path } = connectionSettings(topic, env);
  let commandPayload;
  try { commandPayload = validateDeviceCommand(typeof command === 'string' ? { command } : command); }
  catch (error) {
    if (error instanceof CommandValidationError) throw new IoTConfigurationError(error.message);
    throw error;
  }
  const { cert, key } = await credentials(env);
  const payload = Buffer.from(JSON.stringify(commandPayload));
  const options = {
    hostname: endpoint, servername: endpoint, port, method: 'POST',
    path,
    cert, key, minVersion: 'TLSv1.2', rejectUnauthorized: true,
    // Node's trusted root certificates verify the AWS ATS endpoint.
    agent: false, signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length },
    ...(port === 443 ? { ALPNProtocols: ['x-amzn-http-ca'] } : {}),
  };
  await new Promise((accept, reject) => {
    const fail = () => reject(new IoTPublishError('Could not reach AWS IoT securely. Check the endpoint, certificate validity, and network access. Delivery may be uncertain; verify the device before retrying.'));
    try {
      const outgoing = request(options, response => {
        const safeHeader = name => {
          const value = response.headers?.[name];
          return typeof value === 'string' && /^[a-zA-Z0-9_:./=+; -]{1,200}$/.test(value) ? value : null;
        };
        const diagnostics = {
          endpoint, port, path, status: response.statusCode,
          requestId: safeHeader('x-amzn-requestid') || safeHeader('x-amz-request-id'),
          errorType: safeHeader('x-amzn-errortype'),
          contentType: safeHeader('content-type'),
        };
        // Discard AWS's body rather than forwarding diagnostic data to the browser.
        response.on('error', fail);
        response.on('aborted', fail);
        response.on('end', () => {
          if (response.statusCode === 200) return accept();
          if ([401, 403].includes(response.statusCode)) return reject(new IoTPublishError('AWS IoT rejected the certificate or policy. Check that the certificate is Active and its attached IoT policy allows iot:Publish on the exact command topic.', diagnostics));
          reject(new IoTPublishError(`AWS IoT did not accept the command (HTTP ${response.statusCode}). Check /api/diagnostics while signed in and compare it with your working local setup.`, diagnostics));
        });
        response.resume();
      });
      outgoing.on('error', fail);
      outgoing.end(payload);
    } catch { fail(); }
  });
}

export function reportedState() {
  // HTTPS publishing cannot subscribe for device reports. Never fall back to IAM.
  return { configured: false, status: null, updatedAt: null, fresh: false };
}
