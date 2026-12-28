<img src="assets/icon.png" width="80" height="80" alt="AI ping bell">

# AI ping for Android

Let your AI get your attention through Google Clock when it needs a decision. Agree on the trigger first. Your AI can request a five-second timer or set an alarm for a specific time.

**Android availability** · Internal testing only. This repository contains the setup kit for testers and plugin authors. It includes no APK, account or shared relay.

[Setup website](https://ryonawa.github.io/ai-ping-setup/) · [Start here](START-HERE.md) · [Download the kit](https://ryonawa.github.io/ai-ping-setup/ai-ping-setup.zip) · [Privacy](https://ryonawa.github.io/ai-ping-setup/privacy/)

## Give this to your AI

> Help me set up AI ping. Read https://raw.githubusercontent.com/RyoNawa/ai-ping-setup/main/START-HERE.md and check compatibility before creating anything. Reuse my existing setup if possible. Keep credentials out of chat. Start with a silent test and ask before making a sound.

## Choose your guide

- [ChatGPT and Codex](docs/chatgpt-codex-setup.md) covers an owner-only Site, Firebase, plugin setup and pairing.
- [Other AI hosts](docs/other-ai-guide.md) covers authentication requirements, tool calls, example code and receipt handling. Verify each host's access before attempting setup.
- [Releases](https://github.com/RyoNawa/ai-ping-setup/releases) track the setup kit independently of Google Play.

The phone needs Google Play services, Google Clock and AI ping. The owner supplies the relay, Firebase project and compatible AI access. One relay holds one active phone registration. Keep the relay private.

## Check the template locally

Use Node.js 24. In the extracted kit, run

```sh
cd relay
npm test
```

This runs simulated delivery tests without a real account or phone. Keep the hidden `.openai` directory when copying files. The template requires the private Sites gateway to identify its owner.

## Support

Email [AI ping support](mailto:aiping@kasugakoki.jp) with the app version, the step that failed and the error wording. Omit connection details, keys, tokens, labels and personal diagnostics. Never post them in a public issue.
