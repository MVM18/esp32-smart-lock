import { connect } from 'mqtt';
import { IoTConfigurationError, IoTPublishError } from './aws.mjs';

export function emqxSettings(topic, env = process.env) {
  const hostname = env.EMQX_HOST?.trim();
  if (!hostname || !/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(hostname)) {
    throw new IoTConfigurationError('Set EMQX_HOST to your broker hostname without a scheme, path, or port.');
  }
  if (!env.EMQX_USERNAME || !env.EMQX_PASSWORD) {
    throw new IoTConfigurationError('Set EMQX_USERNAME and EMQX_PASSWORD on the server.');
  }
  const destination = typeof topic === 'string' ? topic.trim() : '';
  if (!destination || /[+#\x00-\x1f\x7f]/.test(destination)) {
    throw new IoTConfigurationError('The EMQX command topic must be a concrete topic.');
  }
  return { hostname, port: 8883, topic: destination };
}

// One short-lived TLS session per command. Broker acknowledgement is distinct
// from physical execution, and no commands are retained or retried by the app.
export async function publishEmqx(topic, payload, env = process.env) {
  const settings = emqxSettings(topic, env);
  const timeoutMs = 8000;
  const client = connect({
    hostname: settings.hostname, port: settings.port, protocol: 'mqtts',
    servername: settings.hostname, rejectUnauthorized: true,
    username: env.EMQX_USERNAME, password: env.EMQX_PASSWORD,
    protocolVersion: 5, clean: true, reconnectPeriod: 0, connectTimeout: timeoutMs,
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      const finish = (error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      client.on('error', finish);
      client.once('close', () => finish(new Error('connection closed')));
      client.on('packetreceive', packet => {
        if (packet.cmd === 'puback' && packet.reasonCode === 16) {
          finish(new IoTPublishError('EMQX reports no subscribers. Check the ESP32 connection and command topic.'));
        }
      });
      client.once('connect', () => {
        client.publish(settings.topic, JSON.stringify(payload), {
          qos: 1, retain: false, properties: { messageExpiryInterval: 10 },
        }, finish);
      });
    });
  } catch (error) {
    if (error instanceof IoTPublishError) throw error;
    throw new IoTPublishError('EMQX could not acknowledge the command. Check the broker, login, and topic permissions. Delivery may be uncertain.');
  } finally {
    client.end(true);
  }
}
