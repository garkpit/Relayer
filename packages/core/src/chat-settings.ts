/**
 * The settings a paired person can see and change from the chat itself, by sending `/settings`.
 *
 * Relayer answers these commands itself, at once, and the assistant never sees them. A Relay that can
 * show buttons (the optional `offer` function) shows each choice as a button; any other Relay gets the
 * same thing as plain text with the command to send. Either way a choice arrives back as an ordinary
 * message, so there is one path through the code.
 *
 * Only settings that change how an answer is made are here. The ones that widen what a texted message
 * can do on the computer (`tools`, `mcpServers`, `command`, `extraArgs`, `keepApiKey`) are left out on
 * purpose: they can be changed only in the settings file, by someone at the computer.
 */
import type { AssistantConfig } from './config.ts';
import type { Choice } from './spec.ts';

export type ChatSettingKey = 'model' | 'effort' | 'hooks' | 'keepOpenMinutes' | 'timestamps' | 'replyTimestamps' | 'startNote';

export interface ChatSettingOption {
	/** What is typed after `/set <name>`. */
	readonly word: string;
	/** What a button or a status line shows. */
	readonly label: string;
	/** The value written to the settings file; `undefined` removes the setting, so its default applies. */
	readonly value: string | number | boolean | undefined;
}

export interface ChatSetting {
	readonly key: ChatSettingKey;
	/** The word used in commands: `/set model sonnet`. */
	readonly name: string;
	readonly title: string;
	/** One or two plain sentences on what it does and what the trade is. */
	readonly about: string;
	readonly options: readonly ChatSettingOption[];
}

const ON_OFF: readonly ChatSettingOption[] = [
	{ word: 'on', label: 'on', value: true },
	{ word: 'off', label: 'off', value: false }
];

export const CHAT_SETTINGS: readonly ChatSetting[] = [
	{
		key: 'model',
		name: 'model',
		title: 'Model',
		about: 'Which Claude model answers. "default" is whatever Claude Code uses at your desk. The smaller ones (sonnet, then haiku) answer faster and think less deeply.',
		options: [
			{ word: 'default', label: 'your default', value: undefined },
			{ word: 'opus', label: 'opus', value: 'opus' },
			{ word: 'sonnet', label: 'sonnet', value: 'sonnet' },
			{ word: 'haiku', label: 'haiku', value: 'haiku' }
		]
	},
	{
		key: 'effort',
		name: 'effort',
		title: 'Thinking',
		about: 'How hard the assistant thinks before it answers. Lower is faster. "default" is your own Claude Code setting, which is usually set for desk work and slow for a text.',
		options: [{ word: 'default', label: 'your default', value: undefined }, ...['low', 'medium', 'high', 'xhigh', 'max'].map((w) => ({ word: w, label: w, value: w }))]
	},
	{
		key: 'hooks',
		name: 'hooks',
		title: 'Desk hooks',
		about: 'Whether your Claude Code hooks run for texts. On a LifeOS install those look up memory before each message, apply the desk reply format, save the chat to memory and check fetched web pages. Off is two to three times faster, and the assistant answers without all of those.',
		options: ON_OFF
	},
	{
		key: 'keepOpenMinutes',
		name: 'keepready',
		title: 'Kept ready',
		about: 'How long the assistant stays started after your last message, so the next answer does not wait for it to start again. Longer uses memory on the computer for longer.',
		options: [
			{ word: '0', label: 'not kept', value: 0 },
			{ word: '5', label: '5 min', value: 5 },
			{ word: '15', label: '15 min', value: 15 },
			{ word: '60', label: '1 hour', value: 60 },
			{ word: '240', label: '4 hours', value: 240 }
		]
	},
	{ key: 'timestamps', name: 'times', title: 'Time on your messages', about: 'Whether the assistant is told when each message was sent and how long since the last one. It has no clock of its own.', options: ON_OFF },
	{ key: 'replyTimestamps', name: 'replytimes', title: 'Time on replies', about: 'Whether each reply starts with a line saying when it was sent.', options: ON_OFF },
	{ key: 'startNote', name: 'startnote', title: 'Start-up note', about: 'Whether you get a short note with the current settings when the assistant has to start up before answering.', options: ON_OFF }
];

export const findSetting = (name: string): ChatSetting | undefined => CHAT_SETTINGS.find((s) => s.name === name.toLowerCase());

/** The current value in words: the matching option's label, or the raw value when the file holds something not on the list. */
export function currentLabel(setting: ChatSetting, config: AssistantConfig): string {
	const value = config[setting.key];
	return setting.options.find((o) => o.value === value)?.label ?? String(value);
}

/** One line with every setting, for the start-up note: "Model: your default · Thinking: low · …". */
export function settingsLine(config: AssistantConfig): string {
	return CHAT_SETTINGS.filter((s) => s.key !== 'startNote')
		.map((s) => `${s.title}: ${currentLabel(s, config)}`)
		.join(' · ');
}

/** What a chat command asks for. `null` means the text is not a settings command and goes to the assistant. */
export type ChatCommand = { readonly kind: 'overview'; /** Send the menu as a new message even when this came from a button. */ readonly fresh?: boolean } | { readonly kind: 'detail'; readonly name: string } | { readonly kind: 'set'; readonly name: string; readonly word: string } | { readonly kind: 'help-set' };

/** Reads `/settings`, `/settings model`, `/set model sonnet` and `/settings new` (the menu as a new message, for the button on the start-up note). A channel may add its bot's name to the command (`/settings@my_bot`); that is dropped. */
export function parseChatCommand(text: string): ChatCommand | null {
	const words = text.trim().split(/\s+/);
	const command = (words[0] ?? '').toLowerCase().replace(/@\w+$/, '');
	if (command === '/settings') return words.length === 1 ? { kind: 'overview' } : words.length === 2 ? (words[1]!.toLowerCase() === 'new' ? { kind: 'overview', fresh: true } : { kind: 'detail', name: words[1]! }) : null;
	if (command === '/set') return words.length === 3 ? { kind: 'set', name: words[1]!, word: words[2]! } : words.length < 3 ? { kind: 'help-set' } : null;
	return null;
}

/** A message with choices under it. `choices` is rows of buttons; `plain` is the same thing for a channel with no buttons. */
export interface Menu {
	readonly text: string;
	readonly choices: readonly (readonly Choice[])[];
	readonly plain: string;
}

/**
 * Every setting with its current value; choosing one opens it. With buttons, the buttons are the list, so
 * the text above them is one line: a second copy of the list in the text looks like something to tap and is not.
 */
export function overviewMenu(config: AssistantConfig, first?: string): Menu {
	const head = first ? `${first}\n\n` : '';
	const lines = CHAT_SETTINGS.map((s) => `${s.title}: ${currentLabel(s, config)}`);
	return {
		text: `${head}Settings for texted answers. Tap one to change it.`,
		choices: lines.map((line, i) => [{ label: line, send: `/settings ${CHAT_SETTINGS[i]!.name}` }]),
		plain: `${head}Settings for texted answers.\n\n${CHAT_SETTINGS.map((s, i) => `${lines[i]}\n  change: /settings ${s.name}`).join('\n')}`
	};
}

/** One setting: what it does, what it is now, and its choices with the current one ticked. `first` goes above, e.g. "Saved." */
export function detailMenu(setting: ChatSetting, config: AssistantConfig, first?: string): Menu {
	const now = currentLabel(setting, config);
	const text = `${first ? `${first}\n\n` : ''}${setting.title}: ${now}\n\n${setting.about}`;
	const options: Choice[] = setting.options.map((o) => ({ label: o.label === now ? `✓ ${o.label}` : o.label, send: `/set ${setting.name} ${o.word}` }));
	const rows: Choice[][] = [];
	for (let i = 0; i < options.length; i += 3) rows.push(options.slice(i, i + 3));
	rows.push([{ label: '‹ All settings', send: '/settings' }]);
	return { text, choices: rows, plain: `${text}\n\nSend one of:\n${setting.options.map((o) => `/set ${setting.name} ${o.word}`).join('\n')}` };
}

/** The note sent when the assistant has to start up before it can answer. */
export function startNote(config: AssistantConfig): Menu {
	const text = `Starting up, one moment.\n${settingsLine(config)}`;
	return { text, choices: [[{ label: 'Settings', send: '/settings new' }]], plain: `${text}\nSend /settings to change these.` };
}
