/**
 * Every command, flag and example of the `relayer` command, in one table. The parser, `relayer help`,
 * the "did you mean" suggestions and docs/cli.md are all made from it, so they cannot disagree.
 */
export interface FlagSpec {
	readonly name: string;
	readonly short?: string;
	readonly help: string;
}

export interface CommandSpec {
	readonly name: string;
	/** Positional arguments as shown in the usage line, e.g. `<relay> <sender-id>`. */
	readonly args: string;
	/** How many positional arguments are needed and allowed. */
	readonly minArgs: number;
	readonly maxArgs: number;
	readonly summary: string;
	readonly detail: string;
	readonly flags: readonly FlagSpec[];
	readonly examples: readonly { readonly command: string; readonly note: string }[];
}

const JSON_FLAG: FlagSpec = { name: 'json', help: 'Print the result as JSON instead of text.' };

export const COMMANDS: readonly CommandSpec[] = [
	{
		name: 'list',
		args: '',
		minArgs: 0,
		maxArgs: 0,
		summary: 'Show the Relays installed on this computer',
		detail:
			'A Relay is a message channel add-on, such as Telegram. Each one is a folder holding a relay.json file. Relayer looks in the LifeOS skills folder (~/.claude/skills) and in any folders named in RELAYER_RELAY_DIRS (separated by ":"). For each Relay this shows its version, how messages reach it, whether its secrets are set, what it connects to and how many senders are paired. A folder whose relay.json is wrong is listed with what is wrong.',
		flags: [JSON_FLAG],
		examples: [
			{ command: 'relayer list', note: 'what is installed and whether it is ready' },
			{ command: 'relayer list --json', note: 'the same, for a script' }
		]
	},
	{
		name: 'doctor',
		args: '',
		minArgs: 0,
		maxArgs: 0,
		summary: 'Check that everything is in place for messages to get through',
		detail:
			'Checks each Relay (its relay.json, its secrets, that it loads, that it can reach its service, that somebody is paired), that the assistant can be started, and whether the background job is running. Each problem comes with what to do about it. Exits 0 when nothing is wrong and 1 when something would stop messages.',
		flags: [JSON_FLAG, { name: 'offline', help: 'Skip the checks that need the network.' }],
		examples: [
			{ command: 'relayer doctor', note: 'the full check' },
			{ command: 'relayer doctor --offline', note: 'without contacting any service' }
		]
	},
	{
		name: 'pair',
		args: '<relay>',
		minArgs: 1,
		maxArgs: 1,
		summary: 'Allow one of your accounts to talk to the assistant',
		detail:
			'Shows a code that works once and for ten minutes. Send it to the Relay from your own account (for Telegram: as a message to your bot); that account is then paired and its messages reach the assistant. Until an account is paired, everything it sends is refused without an answer. The command waits until the code is used or runs out. If Relayer is not already running, it listens itself while it waits.',
		flags: [
			JSON_FLAG,
			{ name: 'list', short: 'l', help: 'Show who is paired on this Relay instead of making a code.' },
			{ name: 'no-wait', help: 'Show the code and return at once. Only useful while Relayer is running.' }
		],
		examples: [
			{ command: 'relayer pair telegram', note: 'make a code and wait for it to be used' },
			{ command: 'relayer pair telegram --list', note: 'who is paired' }
		]
	},
	{
		name: 'unpair',
		args: '<relay> <sender-id>',
		minArgs: 2,
		maxArgs: 2,
		summary: 'Stop a paired account from talking to the assistant',
		detail: 'Removes one pairing. The sender id is the number shown by "relayer pair <relay> --list". That account\'s next message is refused.',
		flags: [JSON_FLAG],
		examples: [{ command: 'relayer unpair telegram 123456789', note: 'remove that Telegram account' }]
	},
	{
		name: 'start',
		args: '',
		minArgs: 0,
		maxArgs: 0,
		summary: 'Listen for messages and answer them, until stopped',
		detail:
			'Starts every installed Relay and stays running. Each message from a paired sender is handed to the assistant (one short Claude Code run per message) and the answer is sent back. Press Ctrl-C to stop. Only one copy can listen at a time. To keep it running in the background and after a restart, use "relayer install-launchd" instead.',
		flags: [{ name: 'json', help: 'Write each log line as JSON. This is the default when the output is not a terminal.' }],
		examples: [{ command: 'relayer start', note: 'listen in this terminal' }]
	},
	{
		name: 'install-launchd',
		args: '',
		minArgs: 0,
		maxArgs: 0,
		summary: 'Keep Relayer running in the background (macOS)',
		detail:
			'Sets up a macOS background job (launchd is the part of macOS that runs background jobs) which runs "relayer start", starts it again if it stops, and brings it back after the computer restarts. Running this again replaces the earlier setup. Its log is written to the logs folder inside Relayer\'s folder.',
		flags: [JSON_FLAG],
		examples: [{ command: 'relayer install-launchd', note: 'set it up and start it' }]
	},
	{
		name: 'uninstall-launchd',
		args: '',
		minArgs: 0,
		maxArgs: 0,
		summary: 'Stop the background job and remove it (macOS)',
		detail: 'Stops the background job and deletes its launchd file. Pairings, settings and logs are kept.',
		flags: [JSON_FLAG],
		examples: [{ command: 'relayer uninstall-launchd', note: 'stop running in the background' }]
	},
	{
		name: 'help',
		args: '[command]',
		minArgs: 0,
		maxArgs: 1,
		summary: 'Show this list, or the details of one command',
		detail: 'With no command, lists every command. With one, shows its usage, flags and examples. "--help" or "-h" after any command does the same.',
		flags: [],
		examples: [
			{ command: 'relayer help', note: 'every command' },
			{ command: 'relayer help pair', note: 'everything about pair' }
		]
	}
];

export const EXIT_CODES: readonly { readonly code: number; readonly meaning: string }[] = [
	{ code: 0, meaning: 'Done.' },
	{ code: 1, meaning: 'Something failed, or "relayer doctor" found a problem.' },
	{ code: 2, meaning: 'The command was not understood (unknown command or flag, missing argument).' },
	{ code: 3, meaning: 'Not set up: a Relay is missing or its relay.json, secrets or settings are wrong.' },
	{ code: 4, meaning: 'Relayer is already listening on this computer.' }
];

export const ENVIRONMENT: readonly { readonly name: string; readonly meaning: string }[] = [
	{ name: 'RELAYER_HOME', meaning: "Relayer's own folder for settings, pairings and logs. Default: ~/.config/relayer" },
	{ name: 'RELAYER_RELAY_DIRS', meaning: 'Extra folders to look in for Relays, separated by ":". Looked in before ~/.claude/skills.' },
	{ name: 'CLAUDE_CONFIG_DIR', meaning: 'The Claude Code folder LifeOS lives in. Default: ~/.claude' },
	{ name: 'NO_COLOR', meaning: 'Set to anything to turn colour off.' }
];

export const findCommand = (name: string): CommandSpec | undefined => COMMANDS.find((c) => c.name === name);

/** How many slips of the fingers (a letter added, dropped, changed, or two neighbours swapped) turn one word into the other. */
export function editDistance(a: string, b: string): number {
	const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
	for (let j = 0; j <= b.length; j++) d[0]![j] = j;
	for (let i = 1; i <= a.length; i++) {
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2]![j - 2]! + 1);
			d[i]![j] = best;
		}
	}
	return d[a.length]![b.length]!;
}

/** The closest of `known` to what was typed, if it is close enough to be a slip of the fingers. */
export function closest(typed: string, known: readonly string[]): string | null {
	let best: string | null = null;
	let bestDistance = Infinity;
	for (const k of known) {
		const d = editDistance(typed.toLowerCase(), k);
		if (d < bestDistance) [best, bestDistance] = [k, d];
	}
	return best !== null && bestDistance <= Math.max(1, Math.floor(typed.length / 3)) ? best : null;
}
