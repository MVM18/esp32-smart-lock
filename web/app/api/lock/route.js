import { config, authorized, sameOrigin, readBody, json } from '../../../lib/control.mjs';
import { publishCommand, reportedState, IoTConfigurationError, IoTPublishError } from '../../../lib/aws.mjs';
import { validateDeviceCommand, CommandValidationError } from '../../../lib/device-commands.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const settings = config();
    if (!authorized(request, settings)) return json({ error: 'Sign in to control this device.' }, 401);
    if (settings.mode === 'demo') return json({ mode: 'demo', configured: false, status: null, fresh: false });
    return json({ mode: 'aws', ...await reportedState() });
  } catch (error) {
    console.error('Status read failed:', error.name);
    return json({ error: 'Unable to read device status.' }, 502);
  }
}

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: 'Request origin rejected.' }, 403);
  try {
    const settings = config();
    if (!authorized(request, settings)) return json({ error: 'Sign in to control this device.' }, 401);
    let body;
    try { body = await readBody(request); } catch { return json({ error: 'Expected a small JSON request.' }, 400); }
    const payload = validateDeviceCommand(body);
    if (settings.mode === 'aws') await publishCommand(settings.topic, payload);
    return json({ mode: settings.mode, command: payload.command, payload, acceptedAt: new Date().toISOString(), confirmed: false });
  } catch (error) {
    console.error('Command publish failed:', error.name, error instanceof IoTPublishError ? error.diagnostics || {} : {});
    if (error instanceof CommandValidationError) return json({ error: error.message }, 400);
    if (error instanceof IoTConfigurationError) return json({ error: error.message }, 503);
    if (error instanceof IoTPublishError) return json({ error: error.message }, 502);
    return json({ error: 'Could not send command. Check server configuration and AWS permissions. Delivery may be uncertain; verify the device before retrying.' }, 502);
  }
}
