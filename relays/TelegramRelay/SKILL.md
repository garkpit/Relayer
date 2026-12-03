---
name: TelegramRelay
version: 0.1.0
description: The Telegram Relay for Relayer, which lets the user text their assistant from Telegram through their own bot. Sets it up, checks it, pairs an account and explains refusals. USE WHEN Telegram is not answering, set up Telegram, pair my Telegram, who is paired on Telegram, Telegram bot token, relayer doctor OR relayer list mentions telegram. NOT FOR iMessage (Relay).
metadata:
  short-description: "Text your assistant from Telegram through your own bot: set it up, check it, pair an account."
evals:
  deterministic:
    - command: 'bun test "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/TelegramRelay"'
      falsifier: "a test fails when a stranger gets an answer, a long reply is not split, or a restart loses a pairing"
license: MIT
---

# TelegramRelay

**Contents:** Ideal State · What to run · Data & Config · Gotchas

This folder is a Relay: an add-on that carries text between one message channel and the assistant. It is
run by Relayer, a small program that finds Relays, decides who may talk to the assistant, runs the
assistant for each message and sends the answer back. This Relay does the Telegram part only: it listens
to the user's own Telegram bot for private text messages and sends text replies.

## Ideal State

- A private text message from a paired Telegram account gets the assistant's answer back in the same chat.
- A message from any other account gets no answer at all and is recorded as refused.
- After the computer restarts, messages are answered again with no manual step.
- `relayer doctor` reports nothing wrong.

## What to run

The assistant does not handle Telegram messages through this skill; Relayer does that in the background.
Use this skill when the user asks about the Telegram connection itself.

| The user wants | Run |
|----------------|-----|
| To know whether Telegram is working, or why it is not answering | `relayer doctor`, then read each line marked `✗` and its `fix:` line to them |
| To set Telegram up for the first time | Walk them through `Setup.md` in this folder, one step at a time |
| To allow a Telegram account | `relayer pair telegram`: give them the code, tell them to send it to their bot, wait for "Paired" |
| To see or remove who is allowed | `relayer pair telegram --list`, then `relayer unpair telegram <sender-id>` |
| To keep it running after a restart | `relayer install-launchd` |

Never read the bot token aloud, print it or put it in a reply. Never pair an account the user has not
asked for in this conversation: pairing decides who may talk to their assistant.

## Data & Config

| What | Where |
|------|-------|
| First-time setup | `Setup.md` in this folder |
| The bot token | `RELAYER_TELEGRAM_BOT_TOKEN` in `~/.config/relayer/secrets.env` (this computer only) |
| Who is paired | `~/.config/relayer/state/telegram/pairing.json` (change it only with `relayer pair` and `relayer unpair`) |
| What the assistant may do for a texted message | `assistant.tools` in `~/.config/relayer/config.json`; reading and looking things up by default |
| The log and the audit trail | `~/.config/relayer/logs/` |

## Gotchas

- **One bot, one listener.** Telegram delivers a bot's messages to one program at a time. If another program uses the same bot, both lose messages and `relayer doctor` says so. Give Relayer a bot of its own.
- **Private chats only.** Messages in group chats are ignored, because a reply there would be read by everyone in the group.
- **Text only in this version.** Photos, voice notes and files are ignored without an answer.
- **A wrong pairing code gets silence**, the same as any message from an unpaired account. That is deliberate.
