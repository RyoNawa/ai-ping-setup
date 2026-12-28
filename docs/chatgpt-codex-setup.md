# AI ping for ChatGPT and Codex

[Start here](../START-HERE.md) · [Other hosts](other-ai-guide.md)

The user controls one private Site and one Firebase project. The Site hosts the connection page and the MCP server. It sends requests through Firebase Cloud Messaging (FCM) to the Android app. The app asks Google Clock to ring. Run the steps below as the user's AI.

## 1. Check access before creating anything

- Look for the owner's existing AI ping connection. If one exists, verify the origin and call `connection_status`. For an already paired phone, confirm the expected device with the owner and go to step 5. A second registration can replace the first phone.
- Check the actual account for private Sites hosting, MCP, database and secret management. Confirm that the user can connect a custom MCP server to their AI. If any of these are unavailable, identify the missing capability before asking for a Firebase project or credentials.
- Verify that the user controls a suitable Firebase project or has approved creating one. The template uses a server-side service-account key. If policy blocks this or there is no secure route to store it, stop. Do not weaken organizational policy. Keep credentials, phone details and service-account files out of chat, prompts, logs, source control and generated plugins.

## 2. Prepare the private relay

Use the contents of [relay/](../relay/) at the root of the owner's Site checkout, including the hidden `.openai` directory. Merge the hosting settings and preserve the Site's own `project_id`. Require MCP capability, a D1 database bound as `DB` and the two migrations in [journal order](../relay/drizzle/meta/_journal.json). Use the hosting workflow to apply pending migrations once. Preserve existing data.

Keep the audience restricted to the owner. The relay trusts the private Sites gateway to establish identity. Anyone invited as a signed-in visitor could access setup details. Never use a public worker or a shared Site.

From the relay directory with Node 24, run `npm test`. Check that the server build includes `dist/server/index.js`, `dist/server/.openai/hosting.json` and `dist/server/drizzle/`. These local tests use simulated transport. The deployable copy needs the owner's Site ID. Keep the distributed template free of IDs and secrets.

<a id="check-the-relay-before-pairing"></a>

## 3. Configure Firebase and validate without delivery

In the owner's project, verify [FCM HTTP v1 access](https://firebase.google.com/docs/cloud-messaging/send/v1-api) and select or register the Android app with package `jp.izumo.aiping`. Keep `phone` as the device name in [bridge.config.json](../relay/bridge.config.json). No custom Android build is needed.

Set the following four **server secrets** through the private hosting controls. Retain valid values when reusing a relay.

| Name | How to populate it |
| --- | --- |
| `DEVICE_KEY` | For a new pairing, generate 32 cryptographically random bytes encoded as 64 lowercase hexadecimal characters. |
| `SITE_ACCESS_TOKEN` | Use the private service access token issued for that Site. This allows the phone through its gateway. It does not sign in an AI as the owner. |
| `FIREBASE_OPTIONS` | Use one JSON object with the four mobile settings below. |
| `FCM_SERVICE_ACCOUNT` | Store the JSON for a dedicated service account in the same project with [FCM send permission](https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send) (`cloudmessaging.messages.create`). The relay needs `project_id`, `client_email` and `private_key`. Keep the key exclusively on the server. |

In the [Android configuration](https://firebase.google.com/docs/android/google-services-plugin-and-file), select the client whose `client_info.android_client_info.package_name` exactly matches the Play package. Do not assume the first client is correct.

| Mobile field | Source in google-services.json |
| --- | --- |
| `project_id` | `project_info.project_id` |
| `sender_id` | `project_info.project_number` as a string |
| `application_id` | Selected client's `client_info.mobilesdk_app_id` |
| `api_key` | Selected client's applicable `api_key[].current_key` |

Deploy privately. Recheck the owner-only audience, database migrations and MCP availability. From the signed-in owner page, `POST /api/diagnostics/fcm` with JSON `{}` on the same origin, or use the pre-pairing MCP check in step 4. Require `ok: true`, `stage: "fcm_validation"`, HTTP 200 and `message_sent: false`. This uses [FCM validation mode](https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send). It checks the sender without contacting a phone.

## 4. Connect the AI

Register the Site's authenticated MCP connection in the owner's account using the [supported plugin flow](https://developers.openai.com/plugins/build/plugins). Check that the endpoint is the verified Site origin followed by `/mcp`. If the host already exposes the tools, skip packaging. Otherwise use the technical connection ID and the origin without a path. From the kit root, replace both placeholders and run

```sh
node scripts/create-plugin.mjs plugin_asdk_app_YOUR_CONNECTION https://your-relay.example ./my-ai-ping-plugin
```

Review `.codex-plugin/plugin.json` and `.app.json`, then install the generated package through the host's supported authoring flow. The plugin refers only to this owner's existing connection. Never distribute that personalized copy to others.

Call `connection_status`. Before pairing, expect `configured` and `setup_export_available` to be true and `phone_connected` to be false. Check `setup_check` against step 3, plus `android_package: "jp.izumo.aiping"` and `device: "phone"`. An older compatible relay may provide the diagnostic route only. Once paired, the pre-pairing check disappears.

## 5. Hand off to the phone owner

Give the user their verified private Site link and these steps in their own language.

1. On your phone, sign in to the private page and tap **Copy connection details**.
2. In AI ping, tap **Set up connection → Paste → Review**. Check the host against the link. Tap **Connect** only if it matches. Keep the copied text private.
3. Allow notifications and **Display over other apps** so AI ping can ask Google Clock to ring while the phone is locked. Tell me when connected.

If this phone is already connected to the intended relay, skip the paste. Check `phone_connected`, `phone_enabled`, the last contact and reported Clock and permission flags. Registration alone cannot establish reachability.

## 6. Test and agree on when to call

Use the [tool contract and acceptance test](other-ai-guide.md#tool-contract). Start with one silent probe and the same ID for status lookup. With the owner's agreement, try one five-second timer while locked. Ask whether it rang. Agree on when to interrupt the owner in future. Do not schedule monitoring or send further sounds by default.

## Troubleshooting

| Symptom | Check next |
| --- | --- |
| Owner sign-in fails or MCP returns 401/403 | Verify the selected owner, Site origin and supported account connection. Never forward identity headers or broaden visibility. |
| Setup unavailable or validation fails | Verify the four secret names, FCM API, project match, permission and deployment revision. Report the failing stage without key material. |
| Registered but silent | Check pause, Google Clock, notification channel, overlay, alarm volume and the last receipt. A normal-priority probe may take six hours during idle. |
| App was force-stopped or phone rebooted | Open AI ping once after a force-stop. Unlock once after reboot. Swiping away a recent app is a different operation. |
| Corrected Firebase options | If the Firebase app ID is unchanged, save the new connection, force-stop and reopen AI ping. A different relay address or Firebase app ID requires resetting local pairing. Obtain the owner's explicit approval before clearing storage. |
