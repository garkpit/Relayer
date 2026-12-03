/**
 * The way in to the assistant. Relayer hands a texted message to an `AssistantDriver` and sends back what
 * it answers. The driver is a swappable part: the one here runs Claude Code (`claude --print`), which works
 * on any install with no special switch. It keeps one run open per conversation for a while, because
 * starting Claude Code afresh for every message costs several seconds; with that switched off it starts
 * one short run per message. A driver that feeds a running session through Claude Code channels can be
 * added beside it without touching anything else.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AssistantConfig } from './config.ts';
import type { Env } from './env.ts';

export interface AssistantTurn {
	readonly text: string;
	/** The name of the channel the message came by, e.g. "Telegram", for the note the assistant is given. */
	readonly channelTitle: string;
	/** The earlier run to continue, or null to start afresh. */
	readonly resumeSessionId: string | null;
}

export interface AssistantAnswer {
	readonly text: string;
	/** The run's id, kept so the next message in the conversation continues it. */
	readonly sessionId: string;
}

export type AssistantFailure = 'not-installed' | 'timed-out' | 'failed' | 'session-gone';

export class AssistantError extends Error {
	constructor(
		public readonly kind: AssistantFailure,
		message: string
	) {
		super(message);
		this.name = 'AssistantError';
	}
}

export interface AssistantDriver {
	/** A short name for logs and `relayer doctor`. */
	readonly name: string;
	/** Can the assistant be run at all? One plain line either way. */
	available(): Promise<{ ok: boolean; detail: string }>;
	ask(turn: AssistantTurn, signal?: AbortSignal): Promise<AssistantAnswer>;
	/** Ends anything the driver left running. Called when Relayer stops, and when a setting changes. */
	close?(): void;
	/** Optional: can the next message in this conversation be answered without the assistant starting up first? */
	isReady?(resumeSessionId: string | null): boolean;
}

const channelNote = (title: string): string =>
	`This message reached you as a text over ${title}, through Relayer. The person is reading on a phone. ` +
	'Answer in plain conversational text, a few short paragraphs at most. No headings, tables, banners or terminal formatting. ' +
	'A message may begin with one line in square brackets starting "[Sent". Relayer adds that line, not the person: it gives the real time the message was sent ' +
	'and how long that was after their previous message and after your last reply. You have no other sense of time passing, so rely on it, and do not repeat it back. ' +
	'Relayer also puts the time at the top of every reply you send, so never write a time line of your own.';

interface ProcessResult {
	readonly code: number | null;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
	readonly spawnError: NodeJS.ErrnoException | null;
}

function run(command: string, args: readonly string[], input: string, opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal }): Promise<ProcessResult> {
	return new Promise((resolve) => {
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		let settled = false;
		const finish = (r: Omit<ProcessResult, 'stdout' | 'stderr' | 'timedOut'>) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			opts.signal?.removeEventListener('abort', stop);
			resolve({ ...r, stdout, stderr, timedOut });
		};
		const child = spawn(command, [...args], { cwd: opts.cwd, env: opts.env, stdio: ['pipe', 'pipe', 'pipe'] });
		const stop = () => child.kill('SIGTERM');
		const timer = setTimeout(() => {
			timedOut = true;
			stop();
			setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
		}, opts.timeoutMs);
		opts.signal?.addEventListener('abort', stop, { once: true });
		child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
		child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
		child.on('error', (err: NodeJS.ErrnoException) => finish({ code: null, spawnError: err }));
		child.on('close', (code) => finish({ code, spawnError: null }));
		child.stdin.on('error', () => undefined);
		child.stdin.end(input);
	});
}

const GONE = /no conversation found|session.*(?:not found|does not exist)/i;
/** How many conversations may each have a run kept open at once. The one unused longest is closed to make room. */
const MAX_OPEN = 4;

interface RunResult {
	readonly text: string;
	readonly sessionId: string | null;
	readonly isError: boolean;
}

/**
 * One Claude Code run kept open: messages go in on its standard input, one JSON line each, and each answer
 * comes back as a "result" line. One message at a time; Relayer already handles a conversation in turn.
 */
class OpenRun {
	lastUsed = Date.now();
	closed = false;
	private buffer = '';
	private stderr = '';
	private waiting: { resolve(r: RunResult): void; reject(e: Error): void } | null = null;
	private idle: ReturnType<typeof setTimeout> | null = null;

	constructor(
		private readonly child: ChildProcessWithoutNullStreams,
		private readonly command: string,
		private readonly onClosed: () => void
	) {
		child.stdout.on('data', (d: Buffer) => this.read(d.toString('utf8')));
		child.stderr.on('data', (d: Buffer) => (this.stderr = (this.stderr + d.toString('utf8')).slice(-2000)));
		child.stdin.on('error', () => undefined);
		child.on('error', (err: NodeJS.ErrnoException) => this.ended(new AssistantError('not-installed', `"${this.command}" could not be started (${err.code ?? err.message}).`)));
		child.on('close', (code) => {
			const detail = this.stderr.trim().slice(0, 400);
			this.ended(GONE.test(this.stderr) ? new AssistantError('session-gone', 'The earlier conversation is no longer there.') : new AssistantError('failed', `Claude Code stopped with ${code === null ? 'no exit code' : `code ${code}`}${detail ? `: ${detail}` : ''}`));
		});
	}

	get busy(): boolean {
		return this.waiting !== null;
	}

	private read(text: string): void {
		this.buffer += text;
		for (let end = this.buffer.indexOf('\n'); end >= 0; end = this.buffer.indexOf('\n')) {
			const line = this.buffer.slice(0, end);
			this.buffer = this.buffer.slice(end + 1);
			const result = line.includes('"result"') ? parseResult(line) : null;
			if (result) this.waiting?.resolve(result);
		}
	}

	private ended(error: AssistantError): void {
		if (this.closed) return;
		this.closed = true;
		if (this.idle) clearTimeout(this.idle);
		this.waiting?.reject(error);
		this.onClosed();
	}

	ask(text: string, timeoutMs: number, timeoutSeconds: number, signal?: AbortSignal): Promise<RunResult> {
		if (this.idle) clearTimeout(this.idle);
		this.lastUsed = Date.now();
		return new Promise((resolve, reject) => {
			const settle = () => {
				clearTimeout(timer);
				signal?.removeEventListener('abort', stopping);
				this.waiting = null;
			};
			this.waiting = { resolve: (r) => (settle(), resolve(r)), reject: (e) => (settle(), reject(e)) };
			const timer = setTimeout(() => {
				this.waiting?.reject(new AssistantError('timed-out', `The assistant took longer than ${timeoutSeconds} seconds and was stopped.`));
				this.close();
			}, timeoutMs);
			const stopping = () => {
				this.waiting?.reject(new AssistantError('failed', 'Relayer is stopping.'));
				this.close();
			};
			signal?.addEventListener('abort', stopping, { once: true });
			if (this.closed) return this.waiting.reject(new AssistantError('failed', 'Claude Code stopped before the message could be sent.'));
			this.child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
		});
	}

	/** Closes the run after it has been unused for this long. */
	restFor(ms: number): void {
		this.lastUsed = Date.now();
		if (this.idle) clearTimeout(this.idle);
		this.idle = setTimeout(() => this.close(), ms);
		this.idle.unref?.();
	}

	close(): void {
		if (this.closed) return;
		this.child.stdin.end();
		this.child.kill('SIGTERM');
		setTimeout(() => this.child.kill('SIGKILL'), 5_000).unref();
		this.ended(new AssistantError('failed', 'The run was closed.'));
	}
}

/** Runs Claude Code: one run kept open per conversation, or one short run per message. */
export class ClaudeCodeDriver implements AssistantDriver {
	readonly name = 'claude-code-run';
	/** Runs kept open, by the id of the conversation's run. */
	private readonly open = new Map<string, OpenRun>();

	constructor(
		private readonly config: AssistantConfig,
		private readonly cwd: string,
		private readonly env: Env
	) {}

	private childEnv(): NodeJS.ProcessEnv {
		const env: NodeJS.ProcessEnv = { ...this.env };
		if (!this.config.keepApiKey) {
			// With a key present Claude Code bills that key per message instead of using the person's sign-in.
			delete env.ANTHROPIC_API_KEY;
			delete env.ANTHROPIC_AUTH_TOKEN;
		}
		// LifeOS hooks read this and skip desktop-only behaviour (speaking aloud, desktop notifications).
		env.LIFEOS_NOTIFICATION_CHANNEL = 'headless';
		return env;
	}

	async available(): Promise<{ ok: boolean; detail: string }> {
		const r = await run(this.config.command, ['--version'], '', { cwd: this.cwd, env: this.childEnv(), timeoutMs: 15_000 });
		if (r.spawnError) return { ok: false, detail: `"${this.config.command}" could not be started (${r.spawnError.code ?? r.spawnError.message}). Install Claude Code, or set assistant.command in config.json to its full path.` };
		if (r.code !== 0) return { ok: false, detail: `"${this.config.command} --version" failed: ${(r.stderr || r.stdout).trim().slice(0, 200)}` };
		return { ok: true, detail: `Claude Code ${r.stdout.trim().split('\n')[0] ?? ''}`.trim() };
	}

	/** The arguments for a run. `keepOpen` asks for a run that takes many messages on its standard input. */
	args(turn: AssistantTurn, sessionId: string, keepOpen = false): string[] {
		return [
			'--print',
			...(keepOpen ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']),
			'--setting-sources', 'user',
			...(this.config.model ? ['--model', this.config.model] : []),
			...(this.config.effort ? ['--effort', this.config.effort] : []),
			// --tools decides which tools exist for this run; --allowedTools lets those run without asking, since
			// nobody is there to ask. Without --tools, a person's own settings could hand a texted message every tool.
			'--tools', this.config.tools.join(','),
			'--allowedTools', this.config.tools.join(','),
			...(this.config.mcpServers ? [] : ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}']),
			...(this.config.hooks ? [] : ['--settings', '{"disableAllHooks":true}']),
			'--append-system-prompt', channelNote(turn.channelTitle),
			...(turn.resumeSessionId ? ['--resume', turn.resumeSessionId] : ['--session-id', sessionId]),
			...this.config.extraArgs
		];
	}

	async ask(turn: AssistantTurn, signal?: AbortSignal): Promise<AssistantAnswer> {
		return this.config.keepOpenMinutes > 0 ? this.askOpenRun(turn, signal) : this.askOnce(turn, signal);
	}

	close(): void {
		for (const run of [...this.open.values()]) run.close();
	}

	/** With runs kept open, ready means this conversation's run is open now. Without, every message starts a run, so only a brand-new conversation counts as starting up. */
	isReady(resumeSessionId: string | null): boolean {
		if (resumeSessionId === null) return false;
		return this.config.keepOpenMinutes > 0 ? this.open.has(resumeSessionId) : true;
	}

	private async askOpenRun(turn: AssistantTurn, signal?: AbortSignal): Promise<AssistantAnswer> {
		const sessionId = turn.resumeSessionId ?? randomUUID();
		let openRun = this.open.get(sessionId);
		if (!openRun) {
			if (this.open.size >= MAX_OPEN) [...this.open.values()].filter((r) => !r.busy).sort((a, b) => a.lastUsed - b.lastUsed)[0]?.close();
			const child = spawn(this.config.command, this.args(turn, sessionId, true), { cwd: this.cwd, env: this.childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
			const started: OpenRun = new OpenRun(child, this.config.command, () => {
				if (this.open.get(sessionId) === started) this.open.delete(sessionId);
			});
			openRun = started;
			this.open.set(sessionId, openRun);
		}
		const result = await openRun.ask(turn.text, this.config.timeoutSeconds * 1000, this.config.timeoutSeconds, signal);
		const text = result.text.trim();
		if (result.isError || !text) {
			openRun.close();
			throw new AssistantError('failed', result.isError ? `Claude Code reported an error${text ? `: ${text.slice(0, 400)}` : ''}` : 'Claude Code finished without an answer.');
		}
		openRun.restFor(this.config.keepOpenMinutes * 60_000);
		return { text, sessionId: result.sessionId ?? sessionId };
	}

	private async askOnce(turn: AssistantTurn, signal?: AbortSignal): Promise<AssistantAnswer> {
		const sessionId = turn.resumeSessionId ?? randomUUID();
		const r = await run(this.config.command, this.args(turn, sessionId), turn.text, { cwd: this.cwd, env: this.childEnv(), timeoutMs: this.config.timeoutSeconds * 1000, ...(signal ? { signal } : {}) });
		if (r.spawnError) throw new AssistantError('not-installed', `"${this.config.command}" could not be started (${r.spawnError.code ?? r.spawnError.message}).`);
		if (r.timedOut) throw new AssistantError('timed-out', `The assistant took longer than ${this.config.timeoutSeconds} seconds and was stopped.`);
		const parsed = parseResult(r.stdout);
		if (r.code !== 0 || !parsed || parsed.isError) {
			const detail = (parsed?.text || r.stderr || r.stdout).trim().slice(0, 400);
			if (turn.resumeSessionId && GONE.test(`${r.stderr}\n${r.stdout}`)) throw new AssistantError('session-gone', `The earlier conversation ${turn.resumeSessionId} is no longer there.`);
			throw new AssistantError('failed', `Claude Code exited with ${r.code === null ? 'no exit code' : `code ${r.code}`}${detail ? `: ${detail}` : ''}`);
		}
		const text = parsed.text.trim();
		if (!text) throw new AssistantError('failed', 'Claude Code finished without an answer.');
		return { text, sessionId: parsed.sessionId ?? sessionId };
	}
}

/** Reads the one JSON object `claude --print --output-format json` writes. */
export function parseResult(stdout: string): { text: string; sessionId: string | null; isError: boolean } | null {
	const trimmed = stdout.trim();
	if (!trimmed) return null;
	// Normally the whole output is the object; if anything was printed before it, take the last line that parses.
	const candidates = [trimmed, ...trimmed.split('\n').reverse()];
	for (const c of candidates) {
		try {
			const v = JSON.parse(c) as { type?: unknown; result?: unknown; session_id?: unknown; is_error?: unknown };
			if (typeof v !== 'object' || v === null || v.type !== 'result') continue;
			return { text: typeof v.result === 'string' ? v.result : '', sessionId: typeof v.session_id === 'string' ? v.session_id : null, isError: v.is_error === true };
		} catch {
			/* not this candidate */
		}
	}
	return null;
}
