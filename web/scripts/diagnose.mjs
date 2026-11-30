import envPackage from '@next/env';
import { connectionDiagnostics } from '../lib/aws.mjs';

envPackage.loadEnvConfig(process.cwd());
try {
  console.log(JSON.stringify(await connectionDiagnostics(), null, 2));
} catch (error) {
  console.error(error.name === 'IoTConfigurationError' ? error.message : 'Unable to inspect the configured certificate.');
  process.exitCode = 1;
}
