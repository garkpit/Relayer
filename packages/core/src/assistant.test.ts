import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AssistantError, ClaudeCodeDriver, parseResult } from './assistant.ts';
import { configSchema } from './config.ts';

const fakeClaude = join(import.meta.dir, '..', '..', '..', 'relays', 'TelegramRelay', 'Tools', 'testing', 'fake-claude.ts');
const base = configSchema.parse({}).assistant;
const made: ClaudeCodeDriver[] = [];
const driver = (over: Partial<typeof base>, env: Record<string, string> = {}) => {
	const d = new ClaudeCodeDriver({ ...base, command: fakeClaude, ...over }, tmpdir(), { PATH: process.env.PATH, HOME: process.env.HOME, ...env });
	made.push(d);
	return d;
};
afterEach(() => {
	for (const d of made.splice(0)) d.close();
});

/** What the stand-in assistant was asked, one entry per message, with the process that answered it. */
async function callLog(): Promise<{ path: string; read: () => Promise<Array<{ args: string[]; text: string; nth: number; pid: number }>> }> {
	const path = join(await mkdtemp(join(tmpdir(), 'relayer-calls-')), 'calls.jsonl');
	return { path, read: async () => (await readFile(path, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)) };
}
const turn = (text: string, resumeSessionId: string | null = null) => ({ text, channelTitle: 'Test', resumeSessionId });

describe('keeping a run open', () => {
	test('the second message of a conversation is answered by the same run, with no fresh start', async () => {
		const log = await callLog();
		const d = driver({}, { FAKE_CLAUDE_LOG: log.path });
		const first = await d.ask(turn('one'));
		const second = await d.ask(turn('two', first.sessionId));
		expect([first.text, second.text]).toEqual(['new: one', 'continuing: two']);
		expect(second.sessionId).toBe(first.sessionId);
		const calls = await log.read();
		expect(calls.map((c) => c.nth)).toEqual([1, 2]);
		expect(calls[0]!.pid).toBe(calls[1]!.pid);
		expect(calls[0]!.args.slice(0, 6)).toEqual(['--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']);
	});

	test('two conversations each get their own run', async () => {
		const log = await callLog();
		const d = driver({}, { FAKE_CLAUDE_LOG: log.path });
		const [a, b] = await Promise.all([d.ask(turn('from a')), d.ask(turn('from b'))]);
		expect(a.sessionId).not.toBe(b.sessionId);
		const calls = await log.read();
		expect(new Set(calls.map((c) => c.pid)).size).toBe(2);
	});

	test('after the run is closed, the next message starts a new one that continues the conversation', async () => {
		const log = await callLog();
		const d = driver({}, { FAKE_CLAUDE_LOG: log.path });
		const first = await d.ask(turn('one'));
		d.close();
		const second = await d.ask(turn('two', first.sessionId));
		expect(second.text).toBe('continuing: two');
		const calls = await log.read();
		expect(calls[0]!.pid).not.toBe(calls[1]!.pid);
		expect(calls[1]!.args[calls[1]!.args.indexOf('--resume') + 1]).toBe(first.sessionId);
	});

	test('a run that dies is forgotten, and the conversation carries on with a new one', async () => {
		const d = driver({});
		const first = await d.ask(turn('one'));
		const err = await d.ask(turn('crash', first.sessionId)).catch((e) => e);
		expect((err as AssistantError).kind).toBe('failed');
		expect((await d.ask(turn('three', first.sessionId))).text).toBe('continuing: three');
	});

	test('an earlier conversation that is no longer there is reported as gone, in both modes', async () => {
		for (const keepOpenMinutes of [15, 0]) {
			const err = await driver({ keepOpenMinutes }).ask(turn('hi', 'gone-session')).catch((e) => e);
			expect((err as AssistantError).kind).toBe('session-gone');
		}
	});

	test('with keeping open switched off, every message is its own short run', async () => {
		const log = await callLog();
		const d = driver({ keepOpenMinutes: 0 }, { FAKE_CLAUDE_LOG: log.path });
		const first = await d.ask(turn('one'));
		await d.ask(turn('two', first.sessionId));
		const calls = await log.read();
		expect(calls[0]!.pid).not.toBe(calls[1]!.pid);
		expect(calls[0]!.args.slice(0, 3)).toEqual(['--print', '--output-format', 'json']);
	});

	test('the effort setting is passed on, and left out when not set', () => {
		expect(driver({}).args(turn('x'), 'id')).not.toContain('--effort');
		const args = driver({ effort: 'low' }).args(turn('x'), 'id');
		expect(args[args.indexOf('--effort') + 1]).toBe('low');
	});
});

describe('running the assistant', () => {
	test('reads the result object, even when something was printed before it', () => {
		expect(parseResult('{"type":"result","is_error":false,"result":"hi","session_id":"abc"}')).toEqual({ text: 'hi', sessionId: 'abc', isError: false });
		expect(parseResult('a warning line\n{"type":"result","is_error":true,"result":"no","session_id":"abc"}')).toEqual({ text: 'no', sessionId: 'abc', isError: true });
		expect(parseResult('')).toBeNull();
		expect(parseResult('{"type":"system"}')).toBeNull();
	});

	test('a run that takes too long is stopped and reported as timed out', async () => {
		const started = Date.now();
		const err = await driver({ timeoutSeconds: 1 }).ask({ text: 'sleep', channelTitle: 'Test', resumeSessionId: null }).catch((e) => e);
		expect(err).toBeInstanceOf(AssistantError);
		expect((err as AssistantError).kind).toBe('timed-out');
		expect(Date.now() - started).toBeLessThan(8000);
	}, 15_000);

	test('a command that is not installed is reported as such, by doctor and by a run', async () => {
		const missing = driver({ command: '/nonexistent/claude' });
		expect(await missing.available()).toMatchObject({ ok: false });
		const err = await missing.ask({ text: 'hi', channelTitle: 'Test', resumeSessionId: null }).catch((e) => e);
		expect((err as AssistantError).kind).toBe('not-installed');
	});

	test('a failing run carries what the command said', async () => {
		const err = await driver({}).ask({ text: 'crash', channelTitle: 'Test', resumeSessionId: null }).catch((e) => e);
		expect((err as AssistantError).kind).toBe('failed');
		expect((err as AssistantError).message).toContain('stand-in failure');
	});

	test('the model and extra arguments from the settings are passed on; the defaults allow reading only', () => {
		const args = driver({ model: 'some-model', extraArgs: ['--max-turns', '5'] }).args({ text: 'x', channelTitle: 'Test', resumeSessionId: 'abc' }, 'unused');
		expect(args).toContain('some-model');
		expect(args.slice(-4)).toEqual(['--resume', 'abc', '--max-turns', '5']);
		expect(base.tools).toEqual(['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch']);
	});

	test('by default the run has only the listed tools and none of the connected services; the settings can widen both', () => {
		const turn = { text: 'x', channelTitle: 'Test', resumeSessionId: null };
		const safe = driver({}).args(turn, 'id');
		expect(safe[safe.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,WebSearch,WebFetch');
		expect(safe[safe.indexOf('--allowedTools') + 1]).toBe('Read,Glob,Grep,WebSearch,WebFetch');
		expect(safe.slice(safe.indexOf('--strict-mcp-config'), safe.indexOf('--strict-mcp-config') + 3)).toEqual(['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}']);
		const wide = driver({ tools: ['Read', 'Bash'], mcpServers: true }).args(turn, 'id');
		expect(wide[wide.indexOf('--tools') + 1]).toBe('Read,Bash');
		expect(wide).not.toContain('--strict-mcp-config');
	});
});
