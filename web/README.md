# Latch ? ESP32 lock control

A Next.js website for the existing ESP32 firmware. Runs locally first. Live commands use **AWS IoT certificate-authenticated HTTPS**, with no IAM access key ID, secret access key, or AWS SDK.

## Parking and lighting controls

The website and ESP32 support AWS IoT Core and EMQX Cloud Serverless. See the
[EMQX setup guide](docs/EMQX-SETUP.md) for configuration and switching providers.

For physical assembly, use the [ESP32 wiring connections guide](docs/WIRING-CONNECTIONS.md), including the component list, resistor values, power rails, GPIO mapping, and buzzer driver.

The dashboard includes automatic gate mode and entrance distance, Auto/On/Off
lighting with a darkness threshold, potentiometer or web brightness selection
at 0/25/50/75/100%, and proximity warning enablement, distance, buzzer test, and
temporary mute. Demo mode has sensor sliders to preview these behaviors.

See [Component controls and firmware command contract](docs/COMPONENT-CONTROLS.md).
The updated firmware accepts all seven control commands. Build and run it using
the [Wokwi simulation guide](docs/WOKWI-SIMULATION.md) to try the sensors and
outputs. Live readings remain unavailable until telemetry is implemented.
Sending a setting to AWS does not confirm that the device applied it; use the
simulator and its Serial Monitor to verify.

## Start locally

Requirements: Node.js 20.9+ and npm. From the codebase folder:

```powershell
cd web
npm.cmd install
npm.cmd run dev
```

Open the Local URL, usually **http://127.0.0.1:3000**. The development server binds to loopback only. Use `npm` instead of `npm.cmd` on macOS/Linux. Stop with Ctrl+C.

The default is DEMO MODE: toggles simulate state and never contact AWS. Your existing `.env.local` may override this. Demo state and recent-command history reset on reload. Optional Google Fonts fall back to system fonts without internet access.

## Connect the physical ESP32

Follow the full **[IoT certificate and policy setup guide](docs/IOT-CERTIFICATE-SETUP.md)**. It includes console steps for creating/activating a certificate, creating a publish-only policy, attaching it, placing certificate files, setting environment variables, and testing commands.

The certificate files belong here:

```text
web/certificates/web-certificate.pem.crt
web/certificates/web-private.pem.key
```

Edit `web/.env.local` without overwriting existing password/secret values:

```dotenv
CONTROL_MODE=aws
CONTROL_PASSWORD="choose-a-private-password-of-at-least-12-characters"
SESSION_SECRET="your-generated-secret-of-at-least-32-characters"
AWS_IOT_ENDPOINT=your-endpoint-ats.iot.ap-southeast-1.amazonaws.com
AWS_COMMAND_TOPIC=devices/BEC038-capstone-thing-medalla/commands
AWS_IOT_HTTPS_PORT=8443
AWS_IOT_CERT_PATH=certificates/web-certificate.pem.crt
AWS_IOT_KEY_PATH=certificates/web-private.pem.key
```

Use the endpoint already configured on the ESP32. Paths are relative to the `web` folder. Generate a session secret if needed:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Restart the website after changing environment variables and sign in with `CONTROL_PASSWORD`. Set `AWS_IOT_HTTPS_PORT=443` if 8443 is blocked; the server automatically uses the required AWS HTTP certificate ALPN.

The migration adds certificate path defaults to an existing `.env.local` and removes obsolete IAM/shadow variable entries from existing `.env.local` and `.env`. It preserves other values and never copies firmware secrets. Certificate files must still be provided by you.

## IoT policy

Use [config/iot-command-policy.json](config/iot-command-policy.json). Replace `REGION` and `ACCOUNT_ID`, then create the policy in **AWS IoT Core > Security > Policies** and attach it to the website certificate. This policy grants only `iot:Publish` on the command topic.

A separate website certificate is preferred. No additional Thing, MQTT client ID, or `iot:Connect` permission is needed for HTTPS publishing. The ESP32 keeps its existing MQTT certificate and connect/subscribe/receive permissions. IoT resource-management permissions are still needed to create/activate certificates and attach policies; ask your instructor if those actions are denied.

## Verify hardware

1. Use real Wi-Fi credentials in the ESP32 firmware. Leave `ENABLE_REMOTE_COMMANDS` and `LOCAL_SERVO_CONTROL` enabled.
2. Wait for `AWS MQTT connected.` in its Serial Monitor at 115200 baud.
3. Subscribe to the command topic in AWS IoT's MQTT test client.
4. Use the website toggle. Unlock sends `{"command":"unlock"}`; lock sends `{"command":"lock"}`.
5. Confirm servo movement, LED response, and `Cloud command applied` in the Serial Monitor.

The backend performs one certificate-authenticated POST with TLS verification, an eight-second timeout, QoS 0, and no retained messages or automatic retries. IAM environment variables are never consulted. HTTPS publishing has no MQTT client ID, so it does not disconnect the ESP32's MQTT connection.

## State and confirmation limits

Live controls show requests accepted by AWS, not verified physical position. The current firmware does not acknowledge cloud commands, and certificate-authenticated HTTPS publishing does not subscribe for reports. The previous optional IAM-based Device Shadow reader has been removed: status stays explicitly unverified and the page may show no confirmation after 15 seconds. `AWS_SHADOW_THING_NAME` is no longer used.

Recent commands are browser-session activity, not an audit log. Physical button events are not reflected on the website. The toggle represents the latest browser request, not measured bolt position. Use the initial **Send lock command** action to request lock while the state is unknown. A future reporting path and optional position sensor can add confirmation.

## Files and validation

```text
app/page.js                       Dashboard, sign-in, connection guide
app/api/session/route.js           Password login and signed sessions
app/api/lock/route.js              Protected command/status API
lib/aws.mjs                       Certificate HTTPS publisher (Node.js only)
lib/control.mjs                   Session signing and request validation
certificates/                     Ignored local credentials
config/iot-command-policy.json    Restricted IoT policy template
docs/IOT-CERTIFICATE-SETUP.md      Full setup and troubleshooting guide
```

```powershell
npm.cmd test
npm.cmd run build
```

Transport tests simulate HTTPS responses, including policy denial, connection errors, ALPN selection, and input validation; they do not contact AWS. Live delivery still requires an active certificate, matching private key, attached policy, and connected ESP32.

Sessions use signed HttpOnly/SameSite cookies, expire after eight hours, and are Secure on HTTPS. Mutations require a matching origin. Certificate files and private environment files are ignored by Git. Never put private keys in browser code, `public/`, or `NEXT_PUBLIC_` variables.

## Later: Vercel

### Compare a working local connection with production

Run `npm.cmd run diagnose` from `web` to print the effective endpoint, port, topic,
request path, runtime, and public certificate SHA-256 fingerprint. This does not
contact AWS or send a command. After deploying the diagnostics update, sign in
to the website and open `/api/diagnostics` on that same domain. Compare those
fields with the local output. Different certificate fingerprints mean production
is using a different certificate; copy the complete matching certificate/key
pair into the Production PEM variables and redeploy. A different fingerprint is
not itself proof that the production certificate is invalid.

The diagnostics route requires the same authenticated session as lock control.
It never returns PEM text, private keys, passwords, or session secrets. Failed
publish requests log only selected request settings and upstream status/request
ID/error-type headers, not AWS response bodies. Existing 404 logs that contain
only `IoTPublishError` are insufficient to establish the root cause.

Set the project Root Directory to `web`. Use the Node.js runtime and server environment variables `AWS_IOT_CERT_PEM` and `AWS_IOT_KEY_PEM` containing the complete PEM text. Actual multiline values or literal newline escape sequences are accepted; inline PEM values override file paths. Keep endpoint, topic, port, password, and session secret configured too.

See the guide for the full deployment configuration. Add shared rate limiting before exposing live controls publicly; the current failed-login delay is a local prototype measure. No deployment is performed by this change.

AWS references: [HTTPS publishing](https://docs.aws.amazon.com/iot/latest/developerguide/http.html), [authentication and ports](https://docs.aws.amazon.com/iot/latest/developerguide/protocols.html).
