# Telegram for the LifeOS 8 texting bridge (working name: Relay+)

[LifeOS](https://github.com/danielmiessler/LifeOS) is an open-source setup that runs on top of Claude Code. One part of it, the **texting bridge** (the `LIFEOS/RELAY` folder), lets you text your AI assistant from your phone. It answers with the same Claude Code, tools and memory you use at your computer. Out of the box the bridge speaks iMessage only.

This folder adds **Telegram** to the bridge on LifeOS 8.761.0, plus changes that make texting faster and easier to steer:

- **Replies come faster after the first one.** The bridge keeps one Claude Code process open per conversation, so a follow-up doesn't wait for a new process to start. After 15 minutes with no texts the process closes, and the next text picks up the same conversation. Every text gets exactly one reply, in order, even when you send several in a row.
- **Replies appear as they are written.** A reply shows up as one message that fills in, instead of arriving all at once at the end. A long reply is split into several messages.
- **Settings from the phone.** `/settings` in the chat opens a menu for the model, effort, voice replies and a few defaults. Nothing in that menu can widen what a text is allowed to do.
- **Time awareness.** Each text tells the assistant when you sent it and how long since your last one, and each reply starts with a timestamp.
- **Voice replies through ElevenLabs** (or Fish Audio), when you turn them on.
- **The assistant knows who you are without looking it up.** The bridge reads your LifeOS identity, goals and memory into each conversation, and starts a fresh process when those files change.

The safety parts of the LifeOS bridge are kept as they are. That means its **texting guard** (a check on every action a text tries to take, which holds risky ones until you approve them with ✅ in the chat), **Security Rings** (who may text the assistant, and what each person may ask for) and the **countersign** (a passphrase you text to unlock sensitive actions). Only the people you list can use the bot.

## Who wrote what

- **LifeOS**, including every file this folder changes: © 2025-2026 Daniel Miessler, MIT licence.
- **The Telegram transport, the `tg:<id>` handle in Security Rings and the texting guard, and the Telegram setup guide**: by **photomohsen**, in [LifeOS pull request 3160](https://github.com/danielmiessler/LifeOS/pull/3160), offered to LifeOS under its MIT licence. The pull request is still open, not merged. Patches `0001` to `0004` here are their four commits, unchanged, with their author line.
- **Everything else** (patch `0005`): by garkpit, MIT. Parts are ported from [Relayer](https://github.com/garkpit/Relayer), also MIT: the timestamp code and its tests, the wording of the settings menu, and the two test fakes. Each of those files names its source at the top.

## What it changes in your LifeOS install

It **patches files that LifeOS ships**, in `~/.claude`: about 17 files in the texting bridge, the texting guard, Security Rings and their docs, plus about 30 new files. If your install has no `LIFEOS/RINGS` folder (some 8.761.0 installs lack it), it adds the stock one, then the patch.

Things to know:

- **A LifeOS update will probably overwrite these files.** Run `bun install.ts status` after any LifeOS update. If it lists changed files, run `bun install.ts restore --force`, then install a copy of this folder made for your new LifeOS version. **There is only one so far, for 8.761.0.**
- **It refuses to install over anything that isn't the stock 8.761.0 file.** That includes your own edits and other patches. It changes nothing when it refuses.
- **Restoring is exact:** `restore` puts back every original file from the backup it made, removes everything it added, and leaves your bridge settings, logs and conversations alone.
- **Telegram is not end-to-end encrypted for bots.** Telegram's servers can read what you and the bot send, so decide what you're comfortable texting.

## What you need

- A Mac with **LifeOS 8.761.0** installed in `~/.claude`, **Claude Code** signed in, **Bun**, and **git** (the Xcode command line tools).
- A **Telegram bot**, made with @BotFather in Telegram (free).
- Optional: an **ElevenLabs** API key for voice replies (`ELEVENLABS_API_KEY` in `~/.claude/.env`). Fish Audio needs `FISH_API_KEY`.

## Install

From this folder:

```bash
bun install.ts install --dry-run   # every check, nothing changed
bun install.ts install
```

`install` reads the assistant's name and your name from your LifeOS install. They are filled into a few files when LifeOS installs. If it can't read them, pass `--da-name NAME --principal-name NAME`.

It backs up every file it will change into `~/.lifeos8-telegram/backup`, then patches. If no `com.lifeos.relay` launchd job exists yet, it writes one so the bridge keeps running and restarts after a crash. Pass `--no-launchd` to skip that.

**It never writes your bot token or the list of who may text.** When it finishes, it prints what to fill in. In short:

1. The bot token goes in `~/.claude/.env` as `LIFEOS_RELAY_TELEGRAM_BOT_TOKEN=…`.
2. Copy `~/.claude/LIFEOS/USER/RELAY/state/bridge-config.telegram.example.json` to `bridge-config.json` in the same folder (`chmod 600`). Put your own `tg:<numeric Telegram id>` in `allowFrom` and `ownChannels.numbers`. Every value in the example is made up.
3. Put the same `tg:<id>` on the `telegram:` line of your entry in `ring-0.yaml`.

If you have never set up LifeOS texting, also **pin the allowlist** and **set the countersign**. The full steps are in `~/.claude/LIFEOS/DOCUMENTATION/Setup/Relay.md` (§ Fill in and § Telegram).

Then start it with `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.lifeos.relay.plist`, and send your bot a text.

## Day to day

```bash
bun install.ts status            # what is installed; bridge, token and settings present or not
bun install.ts update            # after replacing this folder with a newer copy
bun install.ts restore           # back to stock LifeOS
```

`update` and `restore` stop the bridge themselves. They refuse if an installed file changed since install (a LifeOS update or a hand edit), and tell you what to do. Every command takes `--help`, and the three that change things take `--dry-run`.

In the chat, `/settings` opens the menu and `/voice` turns voice replies on, off, or on for the next reply only.

## What has been proved, and what has not

All of this was tested on **one Mac, by one person, over a few days** (5 and 6 December 2026). Times come from the bridge's own log.

**Proved, with real texts from a phone:**

- Texts and replies in order, one reply per text, including 13 texts sent in under a minute.
- With the process kept open, follow-up replies took a median of 3.0 s, against 6.0 s for the first reply.
- Streaming: the first words appeared after a median of about 2 s.
- Lost replies and stalls caused by a flaky connection to Telegram were fixed and not seen again. Every call to Telegram now uses a fresh connection, and a failed send is retried. The cost: a retry can occasionally send a reply twice.
- The settings menu: switching model, effort and voice took effect on the next text.
- Time lines on texts and replies, and an ElevenLabs voice reply.
- A risky action held by the guard ran exactly once after ✅. Proved with Claude Code directly, and by an automated test through the real guard.
- This installer: install, the tests in the installed tree, update, restore (checked byte for byte against the original files), and install again.

**Not proved:**

- **Fish Audio voice:** never run (no key on the test Mac).
- **Running texts without your computer's Claude Code settings and hooks** (a setting in the menu): tested only by automated tests.
- **Reports from background agents** arriving later as their own message: proved with Claude Code directly and in automated tests, not from a phone.
- **"Knows who you are without looking it up":** your goals do reach the conversation, but asked "What are my goals for 2026?", the assistant answered correctly and still opened the goals file, because LifeOS's summary shortens each goal. That's not fixed yet.
- **Voice notes you send** (speech to text): not tested since these changes.
- **Group chats, or anyone but the owner texting the bot:** not tried.
- **Any second Mac, a fresh LifeOS install, Linux or Windows, and any LifeOS version but 8.761.0:** not tried.
- **LifeOS's Relay host app** (which iMessage needs) was not used. The bridge ran under the plain launchd job this installer writes.

## Tests

The tests run without a network, a Telegram bot or a real Claude Code: they use a fake Telegram server and a fake Claude Code. From a clone of the patched LifeOS repository (the `relay-plus` branch of https://github.com/garkpit/LifeOS, or upstream LifeOS at commit `94bd8f2` with the five patches applied):

```bash
cd LifeOS/install && bun install
CLAUDE_CONFIG_DIR="$PWD" bun test LIFEOS/RELAY/bridge LIFEOS/RINGS hooks/lib/texting-guard-relayplus.test.ts hooks/lib/texting-guard-telegram.test.ts
```

`CLAUDE_CONFIG_DIR` points the bridge at the clone instead of your own `~/.claude`. Without it, three test files look for an installed LifeOS there. In an installed tree, run the same `bun test` line from `~/.claude`.

## What is in this folder

- `install.ts`: the installer (install, update, restore, status).
- `patches/`: five patches against LifeOS commit `94bd8f2` (release 8.761.0). `0001`–`0004` are pull request 3160; `0005` is everything else, as one patch.
- `stock/LIFEOS/RINGS/`: the stock Security Rings folder from LifeOS 8.761.0, used only when an install lacks it.
- `com.lifeos.relay.plist.template`: the launchd job, which is LifeOS's own template without the Relay host app.
- `VERSION`: which build of the patch this is.
- `LICENSE-LifeOS`: LifeOS's MIT licence, which covers the LifeOS code in `patches/` and `stock/`.
