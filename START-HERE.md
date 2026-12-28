# Set up AI ping with your AI

Give this file and the complete setup kit to the AI that will call you. You can tell it when a decision is urgent enough for a five-second timer in Google Clock. You can also request an alarm at a particular time.

## Get the files

[Download the setup kit](https://ryonawa.github.io/ai-ping-setup/ai-ping-setup.zip) or use [the public repository](https://github.com/RyoNawa/ai-ping-setup). Extract the complete archive, including hidden files. The Android app is in internal testing. Confirm the owner has access to the app before provisioning anything.

## Copy this request

> Help me set up AI ping using https://raw.githubusercontent.com/RyoNawa/ai-ping-setup/main/START-HERE.md. Check whether you can authenticate to a private relay from the place where you will actually run. Reuse my compatible setup if I already have one. Explain any missing capability before creating resources. Keep my credentials out of chat. Handle the technical work and tell me only when I need to sign in, approve access or use my phone. Start with a silent test. Ask before making a sound.

## For the AI

1. **Check the host first.** You need a trusted owner account, an authenticated MCP client and a phone with Google Play services, Google Clock and AI ping for Android (`jp.izumo.aiping`). The supplied relay requires an owner-only Site with a database, secret storage and MCP. Check that the intended host can use this identity, including in background tasks if requested. Stop if it cannot. The kit includes no shared server, subscription or login.
2. **Choose one path.** For ChatGPT or Codex, use the [private relay and plugin guide](docs/chatgpt-codex-setup.md). For another host, start with the [integration guide](docs/other-ai-guide.md). The host must support owner authentication to the relay. A new plugin alone cannot supply access.
3. **Reuse what belongs to the owner.** Look for an existing AI ping connection. If it is the right relay and phone, use it. A relay holds one active phone registration. Never overwrite another pairing, clear phone storage, change an organization's security policy, start a paid service or expose a relay publicly during setup.
4. **Let the user pair privately.** Give the owner the verified URL of their own private setup page. On the phone, copy the connection details directly into AI ping, review the hostname and grant the requested permissions. Never ask for the clipboard contents. The owner can pause new calls in AI ping and manage existing alarms in Google Clock.
5. **Report what worked.** Check registration, then request one silent probe. A device receipt confirms that path. With permission, try one timer while the phone is locked. Record the owner's answer. Test scheduled alarms and unattended runs separately if needed. A missing response never authorizes another sound.

## When to call

Agree on a specific trigger with the user. For example, “If my approval is the only thing holding up today's submission, post the decision and ping me once.” Finish independent work and put the decision in the conversation first. Use a short label in the user's language with no private details. A label can appear on the lock screen.

AI ping depends on the network, the phone and Clock settings. Keep an independent way to handle emergencies.
