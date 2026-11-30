import { config, authorized, json } from '../../../lib/control.mjs';
import { connectionDiagnostics, IoTConfigurationError } from '../../../lib/aws.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Read-only: loads local configuration, validates the key pair, and fingerprints
// the public certificate. It never contacts AWS or publishes a command.
export async function GET(request) {
  try {
    const settings = config();
    if (!authorized(request, settings)) return json({ error: 'Sign in to view connection diagnostics.' }, 401);
    if (settings.mode !== 'aws') return json({ mode: settings.mode, message: 'AWS mode is not enabled.' });
    return json(await connectionDiagnostics());
  } catch (error) {
    if (error instanceof IoTConfigurationError) return json({ error: error.message }, 503);
    return json({ error: 'Could not inspect the configured IoT certificate.' }, 503);
  }
}
