# Build an AI ping integration for another host

[Start here](../START-HERE.md) · [Private relay setup](chatgpt-codex-setup.md)

Use this guide to build a plugin for an AI that can authenticate to the user's private AI ping relay. The supplied Android app needs no changes. The tested route uses ChatGPT or Codex with a private Sites MCP connection. Test other hosts individually, including any scheduled execution mode.

## Check compatibility before starting

1. Verify the user's intended relay origin and owner account. Confirm the host can authenticate to that private Site as the owner via a supported MCP connection. Ask for the relay origin only. Never request the phone's connection JSON, a service access token or Firebase credentials.
2. Check that the host can keep authorization in its official credential store, preserve request IDs between runs and use the connection in the intended execution mode. Confirm interactive and unattended permissions independently.
3. If owner authentication is unavailable, report the missing capability and stop before creating infrastructure. The supplied relay has no general-purpose bearer-token sender API, independent per-AI credentials or cross-user isolation. A host with only arbitrary HTTPS access needs additional adapter development. A phone credential cannot grant owner access. Never publish the relay, spoof identity headers or reuse a browser session cookie.

A supported connection exposes owner-level data, including recent labels and phone diagnostics. Use it only with an AI the owner trusts with that information. Do not forward raw status payloads to another service. For a separately hosted adapter, design verified user identity, minimum permissions, independent revocation and per-sender access to receipts before enabling calls.

## Tool contract

Use an authenticated MCP client for `<verified-owner-origin>/mcp`. Initialize the session and call `tools/list`. Compare the available tools with [tools.json](../relay/tools.json). Expose only the four ordinary tools below. Keep the optional owner diagnostic `repeat_probe` out of routine automations.

| Tool | Arguments | Effect |
| --- | --- | --- |
| `connection_status` | `{}` | Read registration and the latest reported state. Before pairing, this kit can also validate the FCM sender without sending a message. |
| `probe_phone` | `{"id":"<new UUID v4>"}` | Request a silent, normal-priority phone check. |
| `request_status` | `{"id":"<existing UUID v4>"}` | Read the receipt for one request. |
| `ping` | `{"id":"<new UUID v4>","kind":"timer","label":"Approve the draft (AI ping)"}` | Request a five-second Google Clock timer. |
| `ping` | `{"id":"<new UUID v4>","kind":"alarm","label":"Review the draft (AI ping)","alarm_at":"<ISO timestamp with offset>"}` | Request a Google Clock alarm for a whole minute, more than 10 seconds ahead and at most 24 hours away. |

- Generate a lowercase UUID v4 per intended operation. Persist it with the exact arguments and user authorization before dispatch. On a timeout, look up that ID first. A transport retry must use the identical ID, caller and arguments within the original window. Never generate a replacement ID because a reply is late.
- For an alarm, resolve the user's time zone and date before dispatch. Use an explicit offset or `Z`, with seconds and fractions zero. Omit `alarm_at` for timers. The relay accepts labels of 1–80 UTF-16 code units without control characters. Use the owner's language and keep sensitive details off the lock screen.
- A JSON-RPC error or `result.isError` means the operation did not return a successful result. Do not treat HTTP 200 alone as success. This server returns JSON inside the first text block.

## Example for a plugin author

The snippet takes a host-provided, authenticated MCP client whose `callTool` returns the MCP result object, plus storage scoped to the current user and task. It only sends a silent probe. Provide durable `load` and `save` functions and serialize runs for the same task. Use a new task for a new test.

```js
async function checkPhone(client, task) {
  async function call(name, args) {
    const result = await client.callTool({name, arguments: args})
    const block = result?.content?.[0]
    if (result?.isError || block?.type !== "text") throw Error("Check relay access")
    return JSON.parse(block.text)
  }
  const state = await call("connection_status", {})
  if (!state.configured || !state.phone_connected || !state.phone_enabled) {
    return {stage: "check_pairing_or_pause"}
  }
  let id = await task.load()
  if (!id) {
    id = crypto.randomUUID().toLowerCase()
    await task.save(id)
    await call("probe_phone", {id})
  }
  const receipt = await call("request_status", {id})
  if (receipt.id !== id || receipt.kind !== "probe") throw Error("Unexpected receipt")
  return {id, delivery: receipt.delivery_state, phone: receipt.device_state}
}
```

On a later run, reuse the saved task to read status. If submission failed before the relay recorded the ID, investigate the error using the recorded request. Do not create a fresh request automatically.

## Interpret a result

| Evidence | What you can tell the user |
| --- | --- |
| `CLOUD_ACCEPTED` | The relay recorded the request. |
| `FCM_ACCEPTED` | Google accepted it for delivery. |
| `FCM_REJECTED` | Google rejected the send. Check sender configuration and registration. |
| `NOT_ACKNOWLEDGED` | No device receipt is available yet. Delayed reporting is possible. |
| `PROBE_RECEIVED` | The phone processed the silent check. |
| `REQUESTED_UNVERIFIED` | The phone asked Google Clock to act. Registration and sound remain unconfirmed. |
| `REJECTED` or `EXPIRED` | Check the safe reason and the original deadline. Do not replace the request automatically. |
| `SEND_UNCERTAIN` or `DISPATCH_UNCERTAIN` | The outcome is unknown. Do not ring again. |
| Owner confirms hearing it | The tested request was audible. |

A probe can wait up to six hours on the Play client. A timer must reach the phone within two minutes. An alarm request expires at the earlier of five minutes after issue or five seconds before the requested time. These are delivery windows. Expiry does not cancel a timer or alarm already set in Clock.

## Acceptance test

1. In the intended account, read `connection_status` and confirm the owner, pairing and enabled state. Send one silent probe and record its UUID. Check later for `PROBE_RECEIVED`. Avoid frequent polling.
2. If unattended use is requested, repeat the silent test from that actual execution mode with a new task. Verify its own receipt. A job starting does not prove the host authenticated.
3. If the user agrees, send one clearly labeled five-second timer with the phone locked. Ask whether it rang. Obtain separate agreement for a scheduled alarm test. Report the outcome of each test separately.
4. During development, test denied access, duplicate submissions and lost responses with a simulated transport. The owner can optionally run `repeat_probe` once on an acknowledged, unexpired silent probe to test duplicate suppression. Never replay a real audible command as a diagnostic.

## Instructions to give the AI

> Use AI ping only for a specific call or trigger the owner agreed to. Finish independent work and put the decision in the conversation first. Send a short reason in the owner's language, normally ending in “(AI ping)”. Never include confidential details. Keep one ID per intended request. A missing answer never authorizes another ring. Report relay acceptance, phone receipt, Clock dispatch and the owner's confirmation separately.
