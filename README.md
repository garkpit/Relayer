# Relayer

Text your [LifeOS](https://github.com/danielmiessler/LifeOS) assistant from Telegram, and from other
message channels as they are added.

LifeOS is Daniel Miessler's open-source AI harness for Claude Code. Version 8 lets you text your
assistant over iMessage through its built-in bridge, called Relay. Earlier versions had a Telegram
bridge; it was removed in July 2026. Relayer brings Telegram back as an add-on, and does it in a way
that lets anyone add another channel without changing LifeOS or Relayer.

There are two parts:

- **A Relay** is an add-on for one channel: a folder with a small manifest (`relay.json`), a setup
  guide, and three functions (listen, reply, say where a pairing code goes). It installs like a LifeOS
  skill. The first one, for Telegram, is in [`relays/TelegramRelay`](relays/TelegramRelay).
- **Relayer** is the small program that finds Relays and runs them. It decides who may talk to your
  assistant, runs the assistant for each message, sends the answer back, and keeps a record.

The contract a Relay follows is one page: [SPEC.md](SPEC.md).

**Status:** version 0.1, first working slice. It passes its tests and answers one person's real
Telegram bot through the real Claude Code on a Mac. It has had a few days of use, not months: expect
rough edges, and please report them. That Mac runs LifeOS 7.40.4. Relayer was built against the folder
layout of LifeOS 8.761.0 and changes no LifeOS file, but it has not yet been run on a version 8 install.

**On LifeOS 8, look at [`lifeos8/`](lifeos8) first.** That folder is a different thing from Relayer: a
set of changes to LifeOS 8.761.0's own texting bridge that adds Telegram to it, with an installer that
can put every file back. It does not use Relayer's contract, pairing or command, and on LifeOS 8 it
does the job Relayer's Telegram Relay does on earlier versions. It is built on LifeOS pull request
3160 by photomohsen. It has been tested on one Mac by one person, on LifeOS 8.761.0 only, and it is
not part of LifeOS or endorsed by its author. Its own [README](lifeos8/README.md) says what is proved
and what is not.

## What it does for you

- **Only you can talk to it.** An account must be paired with a code shown on your own computer. Anyone else gets no answer at all, and each refusal is recorded.
- **It runs your real assistant.** A message is answered by Claude Code running in your LifeOS folder, the same way LifeOS's own iMessage bridge does. Relayer keeps that run open for fifteen minutes after your last message, so only the first message of a chat waits for Claude Code to start. A conversation keeps its thread until it has been quiet for four hours.
- **It tells the assistant the time.** An assistant has no clock, so two messages twenty seconds apart and two messages twenty days apart look the same to it. Relayer puts one line above every message saying when it was sent and how long that was after your previous one. You never see the line.
- **It is careful by default.** For a texted message the assistant can read and look things up, and nothing else: no commands, no file changes, none of your connected services, whatever your Claude Code settings allow at your desk. You widen that if you choose. No port is opened on your computer.
- **It stays up.** One command sets up a macOS background job that restarts it and brings it back after a reboot.
- **It tells you what is wrong.** `relayer doctor` checks every part and says what to do about each problem.

## Quick start (Telegram, macOS)

You need LifeOS (or any Claude Code install that is signed in) and [Bun](https://bun.sh).

```sh
git clone https://github.com/garkpit/Relayer.git ~/Relayer
cd ~/Relayer && bun install && bun run install:bin
ln -s ~/Relayer/relays/TelegramRelay ~/.claude/skills/TelegramRelay
```

Then make a Telegram bot, save its token, pair your account and start it. The full walk-through, with
every command, is [relays/TelegramRelay/Setup.md](relays/TelegramRelay/Setup.md).

```sh
relayer doctor           # what still needs setting up
relayer pair telegram    # shows a code; send it to your bot from your own account
relayer install-launchd  # keep it running
```

## The command

| Command | What it does |
|---------|--------------|
| `relayer list` | Show the Relays installed on this computer |
| `relayer doctor` | Check that everything is in place for messages to get through |
| `relayer pair <relay>` | Allow one of your accounts to talk to the assistant |
| `relayer unpair <relay> <sender-id>` | Stop a paired account |
| `relayer start` | Listen and answer in this terminal, until stopped |
| `relayer install-launchd` | Keep Relayer running in the background (macOS) |
| `relayer uninstall-launchd` | Stop the background job and remove it |

Every command has `--help` and `--json`. Full reference: [docs/cli.md](docs/cli.md).

## Where things are kept

Everything Relayer writes is in one folder that stays on this computer, `~/.config/relayer`
(or `RELAYER_HOME`), readable by you alone.

| File | What it holds |
|------|---------------|
| `secrets.env` | Tokens for your Relays, as `NAME=value` lines |
| `config.json` | Optional settings; every value has a default |
| `state/<relay>/pairing.json` | Who is paired |
| `state/<relay>/sessions.json` | Which assistant run each conversation continues |
| `logs/relayer.log` | The background job's log |
| `logs/audit.jsonl` | One line per action: who, when, and whether it was allowed. Never what was said |

## If answers are slow

Two settings in `~/.config/relayer/config.json` decide most of the wait:

- `assistant.effort` is how hard the assistant thinks before answering a text: `low`, `medium`, `high`, `xhigh` or `max`. Left out, it uses your own Claude Code setting, which is often tuned for long desk work and can add ten seconds or more to a one-line answer. `low` suits most texts.
- `assistant.keepOpenMinutes` (default 15) is how long a conversation's run stays open after its last message. While it is open, the next answer skips Claude Code's start-up and any start-up hooks, which on a full LifeOS install is several seconds. Each open run uses memory, and at most four are kept; `0` starts a fresh run for every message.

`assistant.model` picks a different model for texts, if you want a faster one than you use at your desk.

## The time on every message

Before a message reaches the assistant, Relayer adds one line above it, for example:

```
[Sent Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London). Their previous message here was sent 20 minutes earlier.]
```

The time is the one the channel gives for when you sent it, written in your computer's time zone. The gap is worked out by Relayer, not left to the assistant, and is remembered even when a conversation has gone quiet for days. If a message was held up (Relayer was off, or the channel was slow) the line also says how late it arrived. Once the assistant has replied, the line also says how long you took to answer that reply. `assistant.timestamps: false` switches the line off, and `assistant.timeZone` names a different zone.

Every reply you get also starts with one short line saying when Relayer sent it, in the same zone, then a blank line, then exactly what the assistant wrote:

```
[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]
```

Relayer adds that line itself, so it is the real time and never the assistant's guess. `assistant.replyTimestamps: false` switches it off.

## Changing settings from your phone

Send `/settings` to your assistant's chat. Relayer answers this itself, at once; the assistant never sees it. You get each setting with its current value, and on Telegram each one is a button: tap it to see what it does and its choices, tap a choice to change it. The change is saved to the settings file, is used from your next message, and is written to the audit trail with who made it. On a channel with no buttons the same menu arrives as text with the command to send, for example `/set model sonnet`.

| Setting | Command word | What it changes |
|---------|--------------|-----------------|
| Model | `model` | Which Claude model answers. Smaller ones are faster. |
| Thinking | `effort` | How hard it thinks before answering. Lower is faster. |
| Desk hooks | `hooks` | Whether your Claude Code hooks run for texts. On a LifeOS install, switching them off makes answers two to three times faster, and the assistant then answers without memory look-ups, the desk reply format, saving the chat to memory, and the check on fetched web pages. |
| Kept ready | `keepready` | How long the assistant stays started after your last message. |
| Time on your messages | `times` | The line that tells the assistant when you wrote. |
| Time on replies | `replytimes` | The line at the top of each reply. |
| Start-up note | `startnote` | The note below. |

When a message finds the assistant not started (the first one after a quiet spell), you get a short note straight away, before the answer, with the settings in use and a Settings button:

```
Starting up, one moment.
Model: your default · Thinking: low · Desk hooks: on · Kept ready: 15 min · Time on your messages: on · Time on replies: on
```

Only someone who is paired can use these commands. The settings that widen what a texted message can do on your computer (`tools`, `mcpServers`, `command`, `extraArgs`, `keepApiKey`) cannot be changed from a chat at all: a phone that is lost or borrowed must not be able to hand itself more of your computer. Change those in the settings file, at the computer.

## Security, plainly

- A message reaches the assistant only if its sender is paired. Pairing needs a code that is shown on your computer, works once and runs out in ten minutes; only its hash is stored, and five wrong guesses lock a sender out until a new code is made.
- Unpaired senders are never answered, so a stranger cannot tell whether anything is there.
- For texted messages the assistant has only reading and look-up tools by default, and none of your connected services (MCP servers). Every other tool is switched off for the run, so your desk settings cannot widen it by accident. Widening it is your choice, in `config.json` (`assistant.tools`, `assistant.mcpServers`). Remember that whatever you allow can be triggered by anything you text, including text you forward from someone else.
- A Relay is handed only the secrets its manifest declares. Relays are code, though, and their declared permissions are shown rather than enforced: install only Relays you trust.
- Message text is never written to Relayer's logs or audit trail. (Claude Code keeps its own session history, as it does for anything you ask it.)
- If an `ANTHROPIC_API_KEY` is in the environment it is hidden from the assistant run, so messages use your Claude sign-in and are not billed per message. Set `assistant.keepApiKey` to change that.

To report a security problem, open a private security advisory on the GitHub repository.

## Writing a Relay

Read [SPEC.md](SPEC.md), then copy [`relays/TelegramRelay`](relays/TelegramRelay): its `Tools/Relay.ts`
is about a hundred lines. A Relay needs nothing from Relayer at run time; it only has to export the
three functions. `relayer list` and `relayer doctor` check a Relay's manifest and tell you what is wrong
with it.

## Working on Relayer

```sh
bun install
bun run check    # type check, tests, and that the generated docs are current
bun run relayer  # the command, from this checkout
```

The tests use a stand-in Telegram server and a stand-in assistant, so they need no bot, no network and
no Claude sign-in. Every action is a Command or a Query sent through a small mediator
([`@garkpit/mediator`](https://github.com/garkpit/GarkpitMediator)); the command line only reads what
was typed and prints the answer. [AGENTS.md](AGENTS.md) has the layout and the rules.

## Credits and licence

MIT, see [LICENSE](LICENSE).

The Telegram Relay is ported from the Telegram module LifeOS itself shipped up to version 7.1.1
(MIT, Copyright (c) 2025 Daniel Miessler). An unchanged copy of that module, with its licence and
where it came from, is kept in [`vendor/pulse-telegram`](vendor/pulse-telegram) for reference. It talks
to Telegram with [grammY](https://grammy.dev) (MIT).

[`lifeos8/`](lifeos8) holds patches to LifeOS (MIT, Copyright (c) 2025-2026 Daniel Miessler). The first
four are the commits of [LifeOS pull request 3160](https://github.com/danielmiessler/LifeOS/pull/3160)
by photomohsen, unchanged and under their name. `lifeos8/stock/` is an unchanged copy of LifeOS's
Security Rings folder. [`lifeos8/README.md`](lifeos8/README.md) has the full list of who wrote what.
