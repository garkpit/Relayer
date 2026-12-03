# The Relay contract, version 1

A **Relay** is an add-on that connects one message channel (Telegram, WhatsApp, Signal, anything that
carries text) to a [LifeOS](https://github.com/danielmiessler/LifeOS) assistant. This page is the whole
contract. If a folder follows it, **Relayer** (the small program in this repository that finds and runs
Relays) can run it without knowing anything about the channel.

The name follows LifeOS version 8, whose own iMessage bridge is called Relay.

## The split of work

A Relay moves text and does nothing else. Relayer does the rest, once, the same way for every channel.

| The Relay does | Relayer does |
|----------------|--------------|
| Listens to its channel and hands over every text message | Decides who is allowed (pairing) and refuses everyone else in silence |
| Sends a reply to a conversation | Runs the assistant and keeps each conversation's thread |
| Says where a pairing code should be sent | Makes the pairing code, checks it, stores who is paired |
| Optionally: a live check, a "working on it" indicator | Finds secrets and hands a Relay only the ones it declared |
| | Keeps the audit trail, the logs and the background job |

So a Relay never sees who is paired, never starts the assistant and never touches another Relay's secrets.
That keeps the part where a mistake would matter (who may talk to your assistant) in one place.

## The folder

A Relay is a folder shaped like a LifeOS version 8 skill, so it installs where skills live
(`~/.claude/skills/<Name>/`) and the assistant can read its instructions.

```
TelegramRelay/
  relay.json      the manifest (below)                                   required
  Setup.md        how to set it up, in the four parts LifeOS asks for    required
  SKILL.md        what the assistant needs to know about this Relay      required to be a LifeOS skill
  Tools/Relay.ts  the entry module (any path inside the folder)          required
  package.json    only if the Relay needs packages of its own
```

`Setup.md` has the four parts LifeOS checks for: *What it does*, *Fill in*, *Accounts and secrets*,
*Prove it works*.

Relayer looks for Relays in `~/.claude/skills` and in any folders named in `RELAYER_RELAY_DIRS`
(separated by `:`). Every folder directly inside those that holds a `relay.json` is a Relay.

## relay.json

```json
{
  "relay": 1,
  "name": "telegram",
  "version": "0.1.0",
  "title": "Telegram",
  "description": "Text your assistant from Telegram: private messages to your own bot in, text replies out.",
  "transport": "long-poll",
  "entry": "Tools/Relay.ts",
  "secrets": [
    { "name": "RELAYER_TELEGRAM_BOT_TOKEN", "description": "The token for a Telegram bot used by Relayer alone, from @BotFather.", "required": true }
  ],
  "permissions": { "network": ["api.telegram.org"] }
}
```

| Field | Rule |
|-------|------|
| `relay` | The contract version. Must be `1`. |
| `name` | The Relay's id, used in commands (`relayer pair telegram`). 2 to 32 lower-case letters, digits or hyphens, starting with a letter. Unique on a computer. |
| `version` | The Relay's own version, like `0.1.0`. |
| `title` | The name people read, up to 40 characters. |
| `description` | One sentence saying what it does, 10 to 300 characters. |
| `transport` | How messages reach the Relay, so people know whether a port is opened: `long-poll` (asks the service for new messages; opens nothing), `webhook` (the service calls in; needs `permissions.listen`), `socket` (holds an outgoing connection open), `local` (reads something on this computer). |
| `entry` | The entry module: a `.ts`, `.js` or `.mjs` file inside the folder, as a relative path with no `..`. |
| `secrets` | The secrets the Relay needs, up to 16. Each has `name` (upper-case, e.g. `MY_TOKEN`), `description` (what it is and where to get it) and `required`. |
| `permissions.network` | The host names the Relay calls out to. |
| `permissions.listen` | The local port it listens on, 1024 to 65535. Required for `webhook`. |

A field the contract does not know is an error, so a misspelling is caught rather than ignored. A
`$schema` field is allowed. The machine-readable version is [`relay.schema.json`](relay.schema.json),
generated from the same definition the checker uses.

**Permissions are declared, not enforced.** Relayer shows them (`relayer list`) so a person can see what a
Relay says it touches before starting it. Nothing stops a Relay's code doing more; install only Relays
you trust, as with any skill.

## The entry module

The entry module's default export is an object with three functions, and optionally three more. The types
are in [`packages/core/src/spec.ts`](packages/core/src/spec.ts); a Relay can import them as types only
or copy them, so it needs nothing from Relayer at run time.

```ts
export default {
  // Listen. Pass EVERY text message to deliver(), whoever sent it. Run until ctx.signal aborts, then return.
  async receive(ctx, deliver) { … },

  // Send text to a conversation. Splitting text too long for the channel is the Relay's job.
  async reply(ctx, to, text) { … },

  // Say where the person sends their pairing code. Relayer makes and checks the code.
  async pair(ctx) { return { text: 'Open Telegram and send the code to @my_bot.' }; },

  // Optional: can the service be reached with these secrets? Shown by `relayer doctor`.
  async check(ctx) { return { ok: true, detail: 'reaches Telegram as @my_bot' }; },

  // Optional: show "working on it" (a typing indicator). Called every few seconds while the assistant runs.
  async working(ctx, to) { … },

  // Optional: send text with rows of choices under it (buttons). Each choice is { label, send }.
  // When the person picks one, pass deliver() a message from them whose text is that choice's `send`.
  async offer(ctx, to, text, choices) { … }
};
```

What the functions are given:

| Value | What it is |
|-------|------------|
| `ctx.secrets` | The secrets the manifest declared, by name. Nothing else. |
| `ctx.stateDir` | A folder that belongs to this Relay alone, for anything it must remember. |
| `ctx.log` | `info`, `warn` and `error`, each taking a message and optional details. Never log a secret or what a message said. |
| `ctx.signal` | Aborted when Relayer is stopping. |
| a message | `{ id, sender: { id, name? }, conversation, text, sentAt }`. `sender.id` is the channel's own stable account id. `conversation` is where a reply goes. |
| `to` | `{ conversation, inReplyTo? }`. `inReplyTo` is the message being answered, for channels that can quote it. |

The rules:

1. **`receive` hands over everything.** It does not filter senders. Relayer refuses unpaired senders, and it can only record a refusal it has seen.
2. **`deliver` returns quickly.** It resolves when Relayer has taken the message, not when it has been answered, so `receive` can carry on listening.
3. **`receive` stops when asked.** After `ctx.signal` aborts it returns promptly. If it throws, Relayer logs it and starts it again after a pause that grows from 3 seconds to a minute.
4. **`sender.id` must be something the channel guarantees.** A display name or a username someone can change is not an identity.
5. **Private conversations only, unless the Relay says otherwise in its Setup.md.** A reply goes to the whole conversation; in a group that means everyone in it.
6. **Errors say what to do.** An error thrown from any function is shown to the person, so it should name the fix, and it must not contain a secret.

## Settings from the chat

A paired person can send `/settings` to see how the assistant answers and change it (`/set model sonnet`).
Relayer answers these itself and the assistant never sees them. A Relay needs to do nothing: the menu
arrives through `reply` as plain text. A Relay that has `offer` gets it as buttons instead, and a picked
choice comes back through `deliver` like any message, so Relayer checks the sender as usual. `send` is at
most 64 characters. Settings that widen what a texted message can do on the computer are not on the menu.

## Pairing

Nobody can talk to the assistant until they are paired, and nothing they send gets an answer.

1. On the computer, `relayer pair <relay>` shows a code: 8 characters, works once, runs out in ten minutes.
2. The person sends that code to the Relay from their own account.
3. The first message carrying the right code pairs that sender. Relayer replies "Paired."

Only the code's hash is stored. A sender who sends a wrong code five times is ignored until a new code is
made. A message from an unpaired sender, with or without a code waiting, never reaches the assistant and
is written to the audit trail as `refused` (who and when, never what was said).

## How the assistant is run

For a message from a paired sender, Relayer runs Claude Code (`claude --print`) from the LifeOS folder and
sends back what it answers. The run is kept open for fifteen minutes after the last message, so later
messages skip Claude Code's start-up; after that, the next message starts a new run that continues the same
conversation, until the conversation has been quiet for four hours. By default the run has reading and
look-up tools only (`Read`, `Glob`, `Grep`, `WebSearch`, `WebFetch`) and none of the person's connected
services; every other tool is switched off for the run, and the settings file widens or narrows that. This is the same way LifeOS version 8's own iMessage bridge runs the assistant, and it
needs no special Claude Code switch.

Above every message Relayer puts one line in square brackets saying when the message was sent (taken from
the message's `sentAt`, so a Relay must fill that in truthfully) and how long that was after the sender's
previous message, because the assistant has no clock of its own. It puts a shorter line of the same kind at
the top of every reply, saying when the reply was sent, so the text handed to `reply` already carries it. A
Relay does nothing for either.

The way in is a swappable part (`AssistantDriver` in `packages/core/src/assistant.ts`). A second driver
that feeds a long-running session through Claude Code channels can be added beside it.

## What version 1 leaves out

Photos, voice notes, files, reactions and edits; group conversations; messages the assistant starts
itself; a registry of Relays. A later version of the contract adds to this one; `relay: 1` folders keep working.
