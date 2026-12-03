/** Relayer's optional settings file, `config.json` in Relayer's folder. Every value has a default. */
import { join } from 'node:path';
import { z } from 'zod';
import type { RelayerPaths } from './env.ts';
import { inTurn, readJson, writeJson } from './json-file.ts';

/**
 * The only tools the assistant has for a texted message unless the settings say otherwise: reading and
 * looking things up, nothing that changes anything. Every other tool is switched off for the run, whatever
 * the person's own Claude Code settings allow at their desk.
 */
export const DEFAULT_TOOLS = ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'] as const;

const assistantSchema = z.strictObject({
	/** The Claude Code command to run for each message. */
	command: z.string().min(1).default('claude'),
	/** A model name passed to Claude Code; left out, Claude Code uses its own default. */
	model: z.string().min(1).optional(),
	/** Puts a line above every message saying when it was sent and how long after the previous one, because the assistant has no clock of its own. */
	timestamps: z.boolean().default(true),
	/** Puts a line at the top of every reply saying when it was sent. */
	replyTimestamps: z.boolean().default(true),
	/** The time zone those times are written in, e.g. "Europe/London". Left out, this computer's own. */
	timeZone: z
		.string()
		.refine((zone) => {
			try {
				new Intl.DateTimeFormat('en-GB', { timeZone: zone });
				return true;
			} catch {
				return false;
			}
		}, 'must be a time zone name such as Europe/London')
		.optional(),
	/** Left true, the person's own Claude Code hooks run for texts as they do at the desk. False switches them all off for texted runs, which is faster. */
	hooks: z.boolean().default(true),
	/** Sends a short note with the current settings when the assistant has to start up before answering. */
	startNote: z.boolean().default(true),
	/** How hard the assistant thinks before answering a text. Left out, it uses the person's own Claude Code setting, which may be slow for a text. */
	effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
	/** How long a conversation's run is kept open after its last message, so the next answer does not pay for starting Claude Code again. 0 starts a fresh run for every message. */
	keepOpenMinutes: z.number().int().min(0).max(240).default(15),
	/** The built-in Claude Code tools the run has. Anything not listed does not exist for a texted message. */
	tools: z.array(z.string().min(1)).default([...DEFAULT_TOOLS]),
	/** Left false, the run starts with none of the person's connected services (MCP servers: mail, calendar, files and so on). */
	mcpServers: z.boolean().default(false),
	/** A run that takes longer than this is stopped and the sender is told. */
	timeoutSeconds: z.number().int().min(10).max(3600).default(300),
	/** A conversation left quiet this long starts afresh, with no memory of the earlier messages. */
	sessionIdleMinutes: z.number().int().min(1).max(10080).default(240),
	/** Extra Claude Code arguments, added last, for anything not covered above. */
	extraArgs: z.array(z.string()).default([]),
	/** Left false, ANTHROPIC_API_KEY is hidden from the run so it uses the Claude sign-in and is not billed per message. */
	keepApiKey: z.boolean().default(false)
});

export const configSchema = z.strictObject({
	assistant: assistantSchema.default(() => assistantSchema.parse({}))
});

export type RelayerConfig = z.infer<typeof configSchema>;
export type AssistantConfig = RelayerConfig['assistant'];

export const configPath = (paths: RelayerPaths): string => join(paths.home, 'config.json');

export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigError';
	}
}

export async function loadConfig(paths: RelayerPaths): Promise<RelayerConfig> {
	const path = configPath(paths);
	let raw: unknown;
	try {
		raw = await readJson<unknown>(path, {});
	} catch (err) {
		throw new ConfigError((err as Error).message);
	}
	const parsed = configSchema.safeParse(raw);
	if (!parsed.success) {
		const lines = parsed.error.issues.map((i) => `  ${i.path.join('.') || 'config.json'}: ${i.code === 'unrecognized_keys' ? `unknown setting ${i.keys.map((k) => `"${k}"`).join(', ')}` : i.message}`);
		throw new ConfigError(`The settings file ${path} has a problem:\n${lines.join('\n')}`);
	}
	return parsed.data;
}

/**
 * Changes one assistant setting in the settings file and returns the assistant settings as they now are.
 * `undefined` removes the setting, so its default applies. Everything else in the file is kept, and the
 * result is checked before anything is written, so a bad value never reaches the file.
 */
export function saveAssistantSetting(paths: RelayerPaths, key: keyof AssistantConfig, value: string | number | boolean | undefined): Promise<AssistantConfig> {
	const path = configPath(paths);
	return inTurn(path, async () => {
		const raw = await readJson<Record<string, unknown>>(path, {});
		const assistant: Record<string, unknown> = { ...((raw.assistant as Record<string, unknown> | undefined) ?? {}) };
		if (value === undefined) delete assistant[key];
		else assistant[key] = value;
		const next = { ...raw, assistant };
		const parsed = configSchema.safeParse(next);
		if (!parsed.success) throw new ConfigError(`The settings file ${path} would not be valid with that change: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
		await writeJson(path, next);
		return parsed.data.assistant;
	});
}
