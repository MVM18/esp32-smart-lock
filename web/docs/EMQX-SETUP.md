# Use EMQX Cloud Serverless

EMQX is a managed MQTT broker that can carry the same parking commands as AWS IoT Core. Choose **Serverless** and set the spend limit to **0** to stay within the free quota of 1 million connection minutes and 1 GB of traffic per month. The broker stops if you exhaust either quota. One ESP32 online for a 31-day month uses about 44,640 connection minutes, plus the dashboard's short connections. See [EMQX spend limits](https://docs.emqx.com/en/cloud/latest/deployments/spend_limit.html).

## Set up the broker

1. Create a private Serverless deployment in the EMQX Cloud console. Copy its broker hostname and download the CA certificate from the connection details. This project connects over MQTT with TLS on port **8883**. [Serverless setup](https://docs.emqx.com/en/cloud/latest/create/serverless.html)
2. Under **Access Control → Authentication**, create two usernames with separate strong passwords, one for the ESP32 and one for the website.
3. Under **Access Control → Authorization**, add these username-specific Allow rules. Then place an **All Users** Deny rule for **Publish and Subscribe** on `#` as the fallback. EMQX evaluates the username rules ahead of the All Users rules. [Authorization setup](https://docs.emqx.com/en/cloud/latest/best_practices/acl_v5.html)

| Account | Action | Exact topic |
| --- | --- | --- |
| ESP32 | Subscribe | `devices/BEC038-capstone-thing-medalla/commands` |
| ESP32 | Publish | `devices/BEC038-capstone-thing-medalla/data` |
| Website | Publish | `devices/BEC038-capstone-thing-medalla/commands` |
| ESP32 | Publish, including retained messages | `devices/BEC038-capstone-thing-medalla/state` |
| Website | Subscribe | `devices/BEC038-capstone-thing-medalla/state` |

For an existing deployment, add the two `/state` rules under **Access Control
→ Authorization → Username**. For the ESP32's Publish rule, allow retained
messages if the console offers a Retain filter. Keep the website account
read-only on the state topic. The ESP32 stores the latest report at the broker.
The dashboard checks it about every two seconds. Reports older than 30 seconds
are stale, and the gate shows its last reported position.

## Configure the ESP32

For separate provider headers, use the templates in `src`: [shared Wi-Fi and
provider selection](../../src/secrets.h.example), [AWS](../../src/secrets_aws.h.example),
and [EMQX](../../src/secrets_emqx.h.example). Copy the template contents into the
corresponding private `.h` files and replace the placeholders. Copy the full PEM
blocks, including the original header and footer. Keep `USE_SPLIT_SECRETS 1` and
the `USE_EMQX` selector in `secrets.h`. Move the existing AWS definitions out of
`secrets.h` into `secrets_aws.h` before enabling split headers.

If you prefer the existing single-header layout, omit `USE_SPLIT_SECRETS` and
follow the instructions below.

Add the following to your private `src/secrets.h` alongside the existing Wi-Fi and AWS settings. Replace all placeholders. Copy the complete downloaded CA PEM, including its BEGIN and END lines. Use a distinct client ID if hardware and Wokwi will connect concurrently. Both would receive commands if they subscribe to the same topic, so run only the intended target during control tests.

```cpp
#define USE_EMQX 1
constexpr char EMQX_HOST[] = "your-broker-hostname";
constexpr char EMQX_CLIENT_ID[] = "medalla-esp32";
constexpr char EMQX_USERNAME[] = "your-esp32-username";
constexpr char EMQX_PASSWORD[] = "your-esp32-password";
constexpr char EMQX_CA[] = R"PEM(
-----BEGIN CERTIFICATE-----
... complete CA certificate ...
-----END CERTIFICATE-----
)PEM";
```

Build and upload with PlatformIO, or rebuild and restart Wokwi. Keep the project's existing simulation settings appropriate to where you run it. Wait for `EMQX MQTT connected.` and the subscription log in the Serial Monitor at 115200 baud.

## Configure the dashboard

Edit `web/.env.local` for local testing. For Vercel, add the same server-side settings to the Production environment and redeploy. Keep your existing `CONTROL_PASSWORD` and `SESSION_SECRET` for sign-in.

```dotenv
CONTROL_MODE=emqx
EMQX_HOST=your-broker-hostname
EMQX_USERNAME=your-website-username
EMQX_PASSWORD=your-website-password
```

Run `npm.cmd run dev` from `web` and sign in. The header should show **EMQX MODE**. Test a lighting or buzzer setting and confirm it in the Serial Monitor. A broker acknowledgement confirms the MQTT publish. Use the device to verify the physical result. The AWS IoT rule associated with `/data` stays in AWS and is separate from this EMQX deployment.

To switch back, set `USE_EMQX` to `0` in `src/secrets.h`, rebuild and upload the firmware, and set `CONTROL_MODE=aws` in the dashboard environment. Restart the local server or redeploy Vercel after changing environment variables. The website and ESP32 must select the same broker.
