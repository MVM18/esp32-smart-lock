# Set up certificate-based website commands

This setup uses only AWS IoT Core resources, not IAM access keys. The website server sends an HTTPS request authenticated with an active IoT certificate and matching private key. The ESP32 stays connected by MQTT and receives the same commands as before.

Your AWS console account still needs permission to manage these IoT resources. Access to the IoT Core console does not guarantee permission to create certificates or policies. If an IoT operation is denied, ask your instructor/admin to perform that operation; IAM user management is not needed for this design.

## 1. Choose your region and endpoint

Use the same AWS region as your ESP32's existing IoT endpoint. Copy `AWS_IOT_ENDPOINT` from `src/secrets.h` into `web/.env.local`, using the hostname only, without `https://`, a port, or a path. You can also find the device data endpoint under AWS IoT Core's Settings or Connect / Domain configurations, depending on the console layout.

For example, an endpoint ending in `.iot.ap-southeast-1.amazonaws.com` uses region `ap-southeast-1`. The endpoint already determines the region; the website no longer needs `AWS_REGION`.

## 2. Create the website's IoT policy

1. Open **AWS IoT Core**, select the correct region, then open **Security > Policies** (some console layouts put this under **Secure**).
2. Select **Create policy**.
3. Name it `medalla-web-command-publisher`.
4. Select the JSON editor and paste the policy from [iot-command-policy.json](../config/iot-command-policy.json):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "iot:Publish",
    "Resource": "arn:aws:iot:REGION:ACCOUNT_ID:topic/devices/BEC038-capstone-thing-medalla/commands"
  }]
}
```

5. Replace `REGION` with your IoT region and `ACCOUNT_ID` with your 12-digit AWS account ID (account menu, without hyphens).
6. Select **Create**.

Use `topic/`, not `topicfilter/`, in this publish resource. Keep the exact topic spelling and case. Do not replace the resource with `*`.

This is an **AWS IoT policy attached to a certificate**, not an IAM user policy. Certificate-authenticated HTTPS publishing has no MQTT client ID and does not require `iot:Connect`, `iot:Subscribe`, or `iot:Receive` for this website. The ESP32 keeps its separate existing MQTT permissions. An explicit deny elsewhere can still block publishing.

## 3. Create a separate certificate for the website

1. In **AWS IoT Core > Security > Certificates**, choose **Create certificate** / **Add certificate**.
2. Choose **Create certificate** / **One-click certificate creation** so AWS generates the certificate and key pair. Console wording varies.
3. Download the **device/client certificate** (usually `.pem.crt`) and the **private key** (usually `.pem.key`). Save the private key now; it cannot be downloaded again later.
4. Set the certificate status to **Active**, either during creation or afterward using the certificate's Actions menu.
5. Attach the `medalla-web-command-publisher` policy. If the wizard offers **Attach a policy**, select it there. Otherwise open the certificate details and use **Actions > Attach policy** or its Policies section.
6. Verify the certificate's attached-policy list contains the policy and its status is **Active**.

No new Thing is required for this static publish-only policy, and you do not need to attach the website certificate to the ESP32 Thing. The certificate and policy must belong to the AWS account and region for your endpoint.

The public-key download is not the private key. The application needs the certificate beginning `-----BEGIN CERTIFICATE-----` and its matching private key beginning `-----BEGIN PRIVATE KEY-----` or `-----BEGIN RSA PRIVATE KEY-----` (other supported unencrypted PEM private-key formats also work).

AWS may offer an Amazon Root CA download too. Keep the website on the ATS endpoint: Node.js verifies its server certificate with its built-in trusted roots, so this app does not require a separate root CA file. Do not disable TLS verification.

Official references: [Create IoT certificates](https://docs.aws.amazon.com/iot/latest/developerguide/device-certs-create.html), [Create IoT policies](https://docs.aws.amazon.com/iot/latest/developerguide/create-iot-resources.html).

## 4. Place the local certificate files

Copy and rename the downloads into this existing folder:

```text
web/
  certificates/
    web-certificate.pem.crt
    web-private.pem.key
```

These files are ignored by Git. Keep them out of `public/`, browser JavaScript, screenshots, and chat messages. Do not replace the ESP32's own certificate files.

To use an existing certificate instead, you must already have its matching private key, it must be Active, and the policy above must be attached to that certificate. Attach an additional policy instead of replacing its working ESP32 policy. A separate website certificate is preferred so it can be revoked independently. HTTPS has no MQTT client ID, so a website HTTPS request does not disconnect the ESP32's MQTT session.

## 5. Update web/.env.local

Keep your existing website password and session secret. Replace the old IAM configuration with:

```dotenv
CONTROL_MODE=aws
CONTROL_PASSWORD="your-existing-private-password"
SESSION_SECRET="your-existing-generated-secret"

AWS_IOT_ENDPOINT=your-endpoint-ats.iot.ap-southeast-1.amazonaws.com
AWS_COMMAND_TOPIC=devices/BEC038-capstone-thing-medalla/commands
AWS_IOT_HTTPS_PORT=8443
AWS_IOT_CERT_PATH=certificates/web-certificate.pem.crt
AWS_IOT_KEY_PATH=certificates/web-private.pem.key
```

The password needs at least 12 characters and session secret at least 32. To generate a session secret if needed:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Paths are relative to `web`, since that is where you run npm. Use `/` in environment file paths. Keep `.env.example` as a template. Existing `.env.local` values take priority over `.env`; check for conflicting settings when switching modes. Use quotes around values containing spaces or `#`. Next.js expands `$` in environment values, so escape it as `\$` if included in a password.

The code no longer reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`, or `AWS_SHADOW_THING_NAME`. You can remove those entries. Do not overwrite an existing `.env.local` by copying the template over it.

## 6. Test the hardware connection

1. Power the physical ESP32 and servo. The ESP32 must use your real Wi-Fi credentials and have internet access.
2. In its Serial Monitor at 115200 baud, wait for `AWS MQTT connected.` and the command subscription request.
3. In AWS IoT's **MQTT test client**, subscribe to:

```text
devices/BEC038-capstone-thing-medalla/commands
```

4. Start or restart the website:

```powershell
cd web
npm.cmd run dev
```

5. Open the Local URL printed by Next.js, usually `http://127.0.0.1:3000`. Verify it says **AWS MODE**, then sign in.
6. Press **Open · 90°**. The MQTT test client should receive `{"command":"unlock"}`. The servo should move to 90° and the red status LED should turn on. The Serial Monitor should show:

```text
Servo GPIO 13: 90 degrees (UNLOCKED).
Command applied: UNLOCKED; gate mode MANUAL.
```

7. Press **Close · 0°**. Expect `{"command":"lock"}`, the servo at 0°, and the red status LED off.

Use **Open** or **Close** on the dashboard. The website displays gate settings
and sensor readings from recent ESP32 reports when status permissions are
enabled. The ESP32 reports its software gate setting because the project has
no physical position sensor. Website commands remain non-retained.

## Enable ESP32 status reporting

Add these permissions to the AWS IoT policies on the two existing certificates.
Use your actual region and account ID in each ARN.

| Certificate | Policy action | Resource suffix after `arn:aws:iot:REGION:ACCOUNT_ID:` |
| --- | --- | --- |
| ESP32 | `iot:Publish`, `iot:RetainPublish` | `topic/devices/BEC038-capstone-thing-medalla/state` |
| Website | `iot:Connect` | `client/garage-web-status-*` |
| Website | `iot:Subscribe` | `topicfilter/devices/BEC038-capstone-thing-medalla/state` |
| Website | `iot:Receive` | `topic/devices/BEC038-capstone-thing-medalla/state` |

The website reads reports over MQTT with TLS on port 8883 with its existing
certificate. The HTTPS command publisher keeps its existing port and permissions.
Use an exact topic for retained replay.
[AWS retained message policies](https://docs.aws.amazon.com/iot/latest/developerguide/retained-message-policy-examples.html)

## 7. Troubleshooting

| Message/symptom | Action |
| --- | --- |
| Cannot read AWS_IOT_CERT_PATH / KEY_PATH | Verify filenames and paths from the `web` directory |
| Certificate/private key could not be loaded | Use the matching PEM certificate and unencrypted private key; a public key is insufficient |
| AWS IoT rejected certificate or policy | Check Active status, attached policy, region, account ID, and exact command topic ARN |
| HTTP 404 only on Vercel | Compare `/api/diagnostics` with `npm.cmd run diagnose`. A trailing newline in the Production topic previously produced `commands%0A`; remove it and redeploy. The updated publisher trims surrounding whitespace and rejects embedded control characters. |
| Could not reach AWS IoT securely | Check internet/endpoint/clock/certificate validity; try `AWS_IOT_HTTPS_PORT=443` and restart if 8443 is blocked |
| MQTT test client receives command but servo does not move | Check the ESP32's own MQTT connection and receive/subscribe permissions, then hardware wiring |
| No device confirmation | Expected: this publish-only connection does not receive device reports |
| Create certificate / create policy / attach policy denied | Ask your instructor to perform the denied IoT operation; certificate publishing does not bypass account restrictions |

For an instructor, the relevant management permissions can include `iot:CreateKeysAndCertificate`, `iot:UpdateCertificate`, `iot:CreatePolicy`, and `iot:AttachPolicy`, plus console list/read permissions. They can create and attach the resources for you instead of granting management access. The certificate itself only needs the single `iot:Publish` policy above.

## Later: Vercel configuration

After local testing, select `web` as the Vercel Root Directory. Keep the Node.js runtime. Configure the endpoint, topic, password, session secret, and HTTPS port in Vercel. Use server environment variables **AWS_IOT_CERT_PEM** and **AWS_IOT_KEY_PEM** for the full downloaded PEM text; do not commit local certificate files. Actual multiline values and literal `\n` sequences are accepted. Nonempty inline values take priority over file paths.

Port 443 is supported with `x-amzn-http-ca` ALPN set automatically; port 8443 is the default. These are documented AWS certificate-authenticated HTTPS options: [protocol table](https://docs.aws.amazon.com/iot/latest/developerguide/protocols.html), [HTTPS publishing](https://docs.aws.amazon.com/iot/latest/developerguide/http.html).

Actual outbound certificate connectivity still needs a deployment test. Add shared login/command rate limiting before exposing live controls publicly. This task does not deploy the site.
