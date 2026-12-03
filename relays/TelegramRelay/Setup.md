# TelegramRelay

Set up texting your assistant from Telegram. About ten minutes, most of it in the Telegram app.

## What it does

You message a Telegram bot that belongs to you. This Relay hears the message and hands it to Relayer,
the small program that runs Relays. Relayer checks the message came from an account you have paired,
runs your assistant on it, and the Relay sends the answer back to the same chat.

It listens by asking Telegram for new messages over an ordinary outgoing connection (long-polling), so
nothing on your computer is opened to the internet. It connects to `api.telegram.org` and nowhere else.
Anyone who is not paired gets no answer, not even an error.

## Fill in

Do these in order. The examples use made-up values.

1. **Get Relayer.** Bun (the JavaScript runtime LifeOS already uses) must be installed.

   ```sh
   git clone https://github.com/garkpit/Relayer.git ~/Relayer
   cd ~/Relayer && bun install && bun run install:bin
   ```

   That puts a `relayer` command in `~/.local/bin`.

2. **Install this Relay as a skill**, by linking this folder into the LifeOS skills folder:

   ```sh
   ln -s ~/Relayer/relays/TelegramRelay ~/.claude/skills/TelegramRelay
   relayer list
   ```

   `relayer list` should now show `telegram`, with its token marked `NOT SET`.

3. **Make a bot** (see *Accounts and secrets* below) and save its token.

4. **Check it:**

   ```sh
   relayer doctor
   ```

   Every line should be `✓` except "paired", which is next.

5. **Pair your own Telegram account:**

   ```sh
   relayer pair telegram
   ```

   It shows a code such as `K7QM 2XWP` and waits. In Telegram, open your bot and send it that code as a
   message. The bot answers "Paired." and the command finishes.

6. **Keep it running** in the background and after a restart (macOS):

   ```sh
   relayer install-launchd
   ```

   On another system, run `relayer start` under your own service manager.

Optional settings go in `~/.config/relayer/config.json`. Every value has a default, so the file is only
needed to change one:

```json
{
  "assistant": {
    "tools": ["Read", "Glob", "Grep", "WebSearch", "WebFetch"],
    "mcpServers": false,
    "timeoutSeconds": 300,
    "sessionIdleMinutes": 240,
    "keepOpenMinutes": 15,
    "effort": "low"
  }
}
```

`tools` is the complete list of Claude Code tools the assistant has when answering a text. The default lets
it read and look things up and nothing else: it cannot run commands, change files or use skills, whatever
your own Claude Code settings allow at your desk. `mcpServers` set to `false` means it also starts without
your connected services (mail, calendar, files and so on). Widen either only if you accept that anything
you text, including text you forward from someone else, can then use them.

`effort` is how hard the assistant thinks before answering a text. Leave it out to use your own Claude Code
setting; set it to `low` if answers feel slow. `keepOpenMinutes` is how long a chat's run stays open after
your last message, so that only the first message of a chat waits for Claude Code to start.

You can change most of these from Telegram itself: send `/settings` to your bot (it is also in the menu
beside the message box) and tap the buttons. `tools` and `mcpServers` can be changed only in this file.

Every reply starts with a line saying when it was sent, and every message reaches the assistant under a
line saying when you sent it. `"replyTimestamps": false` and `"timestamps": false` switch those off.

## Accounts and secrets

You need a Telegram account and one bot. The bot is free and takes a minute.

1. In Telegram, open a chat with **@BotFather** (Telegram's own bot for making bots).
2. Send `/newbot`. Give it a name (for example `Olive's Assistant`) and a username ending in `bot` (for example `olive_assistant_bot`).
3. BotFather replies with a token that looks like `1234567890:AAH-made-up-token-value`.
4. Put the token in Relayer's own secrets file, which stays on this computer:

   ```sh
   mkdir -p ~/.config/relayer && chmod 700 ~/.config/relayer
   echo 'RELAYER_TELEGRAM_BOT_TOKEN=1234567890:AAH-made-up-token-value' >> ~/.config/relayer/secrets.env
   chmod 600 ~/.config/relayer/secrets.env
   ```

   LifeOS's own `~/.claude/.env` works too; Relayer reads its own file first.

Three things to know about the token:

- **Use a bot that belongs to Relayer alone.** Telegram delivers a bot's messages to one program at a time. A bot shared with another bridge loses messages on both sides.
- **One bot per computer.** If you run Relayer on two computers, make two bots; otherwise the two computers take each other's messages.
- **The token is the bot.** Anyone holding it can read what is sent to the bot and answer as it. If it leaks, send `/revoke` to @BotFather and save the new one.

The token alone does not let anyone talk to your assistant. That takes pairing, and a pairing code is
only ever shown on your own computer.

## Prove it works

1. `relayer doctor` ends with "Everything needed is in place."
2. From your paired account, send your bot `What day is it?`. An answer comes back within about 30 seconds, and "typing…" shows while it is working.
3. From a different Telegram account (a friend's, or a second one of yours), send the bot anything. Nothing comes back. On the computer, the refusal is in the log:

   ```sh
   grep refused ~/.config/relayer/logs/relayer.log | tail -1
   ```

4. Restart the background job and send another message; it is answered with no other step:

   ```sh
   launchctl kickstart -k gui/$(id -u)/com.garkpit.relayer
   ```

If a step fails, `relayer doctor` says which part is wrong and what to do about it.
