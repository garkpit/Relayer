# The `relayer` command

> Generated from `packages/cli/src/commands.ts` by `bun run docs`. Do not edit by hand; `bun run check` fails when this page is out of date.

`relayer` lists, checks, pairs and runs Relays: message channel add-ons, such as Telegram, that let you text your LifeOS assistant.

| Command | What it does |
|---------|--------------|
| [`list`](#relayer-list) | Show the Relays installed on this computer |
| [`doctor`](#relayer-doctor) | Check that everything is in place for messages to get through |
| [`pair`](#relayer-pair) | Allow one of your accounts to talk to the assistant |
| [`unpair`](#relayer-unpair) | Stop a paired account from talking to the assistant |
| [`start`](#relayer-start) | Listen for messages and answer them, until stopped |
| [`install-launchd`](#relayer-install-launchd) | Keep Relayer running in the background (macOS) |
| [`uninstall-launchd`](#relayer-uninstall-launchd) | Stop the background job and remove it (macOS) |
| [`help`](#relayer-help) | Show this list, or the details of one command |

## relayer list

Show the Relays installed on this computer.

```
relayer list [--json]
```

A Relay is a message channel add-on, such as Telegram. Each one is a folder holding a relay.json file. Relayer looks in the LifeOS skills folder (~/.claude/skills) and in any folders named in RELAYER_RELAY_DIRS (separated by ":"). For each Relay this shows its version, how messages reach it, whether its secrets are set, what it connects to and how many senders are paired. A folder whose relay.json is wrong is listed with what is wrong.

| Flag | What it does |
|------|--------------|
| `--json` | Print the result as JSON instead of text. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer list         # what is installed and whether it is ready
relayer list --json  # the same, for a script
```

## relayer doctor

Check that everything is in place for messages to get through.

```
relayer doctor [--json] [--offline]
```

Checks each Relay (its relay.json, its secrets, that it loads, that it can reach its service, that somebody is paired), that the assistant can be started, and whether the background job is running. Each problem comes with what to do about it. Exits 0 when nothing is wrong and 1 when something would stop messages.

| Flag | What it does |
|------|--------------|
| `--json` | Print the result as JSON instead of text. |
| `--offline` | Skip the checks that need the network. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer doctor            # the full check
relayer doctor --offline  # without contacting any service
```

## relayer pair

Allow one of your accounts to talk to the assistant.

```
relayer pair <relay> [--json] [--list] [--no-wait]
```

Shows a code that works once and for ten minutes. Send it to the Relay from your own account (for Telegram: as a message to your bot); that account is then paired and its messages reach the assistant. Until an account is paired, everything it sends is refused without an answer. The command waits until the code is used or runs out. If Relayer is not already running, it listens itself while it waits.

| Flag | What it does |
|------|--------------|
| `--json` | Print the result as JSON instead of text. |
| `-l, --list` | Show who is paired on this Relay instead of making a code. |
| `--no-wait` | Show the code and return at once. Only useful while Relayer is running. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer pair telegram         # make a code and wait for it to be used
relayer pair telegram --list  # who is paired
```

## relayer unpair

Stop a paired account from talking to the assistant.

```
relayer unpair <relay> <sender-id> [--json]
```

Removes one pairing. The sender id is the number shown by "relayer pair <relay> --list". That account's next message is refused.

| Flag | What it does |
|------|--------------|
| `--json` | Print the result as JSON instead of text. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer unpair telegram 123456789  # remove that Telegram account
```

## relayer start

Listen for messages and answer them, until stopped.

```
relayer start [--json]
```

Starts every installed Relay and stays running. Each message from a paired sender is handed to the assistant (one short Claude Code run per message) and the answer is sent back. Press Ctrl-C to stop. Only one copy can listen at a time. To keep it running in the background and after a restart, use "relayer install-launchd" instead.

| Flag | What it does |
|------|--------------|
| `--json` | Write each log line as JSON. This is the default when the output is not a terminal. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer start  # listen in this terminal
```

## relayer install-launchd

Keep Relayer running in the background (macOS).

```
relayer install-launchd [--json]
```

Sets up a macOS background job (launchd is the part of macOS that runs background jobs) which runs "relayer start", starts it again if it stops, and brings it back after the computer restarts. Running this again replaces the earlier setup. Its log is written to the logs folder inside Relayer's folder.

| Flag | What it does |
|------|--------------|
| `--json` | Print the result as JSON instead of text. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer install-launchd  # set it up and start it
```

## relayer uninstall-launchd

Stop the background job and remove it (macOS).

```
relayer uninstall-launchd [--json]
```

Stops the background job and deletes its launchd file. Pairings, settings and logs are kept.

| Flag | What it does |
|------|--------------|
| `--json` | Print the result as JSON instead of text. |
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer uninstall-launchd  # stop running in the background
```

## relayer help

Show this list, or the details of one command.

```
relayer help [command]
```

With no command, lists every command. With one, shows its usage, flags and examples. "--help" or "-h" after any command does the same.

| Flag | What it does |
|------|--------------|
| `-h, --help` | Show the help for this command. |

Examples:

```
relayer help       # every command
relayer help pair  # everything about pair
```

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Done. |
| 1 | Something failed, or "relayer doctor" found a problem. |
| 2 | The command was not understood (unknown command or flag, missing argument). |
| 3 | Not set up: a Relay is missing or its relay.json, secrets or settings are wrong. |
| 4 | Relayer is already listening on this computer. |

## Environment

| Variable | Meaning |
|----------|---------|
| `RELAYER_HOME` | Relayer's own folder for settings, pairings and logs. Default: ~/.config/relayer |
| `RELAYER_RELAY_DIRS` | Extra folders to look in for Relays, separated by ":". Looked in before ~/.claude/skills. |
| `CLAUDE_CONFIG_DIR` | The Claude Code folder LifeOS lives in. Default: ~/.claude |
| `NO_COLOR` | Set to anything to turn colour off. |
