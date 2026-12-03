/** Stand-ins for tests: a temporary home, a made-up Relay folder and an assistant that answers at once. Nothing here touches a real home folder, launchd or the network. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssistantAnswer, AssistantDriver, AssistantTurn } from '../assistant.ts';
import type { Env } from '../env.ts';
import type { CommandResult, Launchctl } from '../service.ts';
import type { Choice, Deliver, InboundMessage, Relay, RelayContext, ReplyTarget } from '../spec.ts';
import { splitReplyStamp, splitStamp } from '../timestamp.ts';

export interface TestHome {
	readonly root: string;
	readonly env: Env;
	readonly relaysDir: string;
	cleanup(): Promise<void>;
}

export async function testHome(extra: Record<string, string> = {}): Promise<TestHome> {
	const root = await mkdtemp(join(tmpdir(), 'relayer-test-'));
	const relaysDir = join(root, 'relays');
	await mkdir(relaysDir, { recursive: true });
	await mkdir(join(root, 'claude'), { recursive: true });
	const env: Env = { HOME: join(root, 'user'), RELAYER_HOME: join(root, 'home'), CLAUDE_CONFIG_DIR: join(root, 'claude'), RELAYER_RELAY_DIRS: relaysDir, PATH: process.env.PATH, ...extra };
	return { root, env, relaysDir, cleanup: () => rm(root, { recursive: true, force: true }) };
}

export const validManifest = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
	relay: 1,
	name: 'pigeon',
	version: '0.1.0',
	title: 'Pigeon',
	description: 'A made-up channel used by the tests.',
	transport: 'local',
	entry: 'Tools/Relay.ts',
	secrets: [{ name: 'PIGEON_TOKEN', description: 'A made-up secret used by the tests.', required: true }],
	permissions: { network: [] },
	...over
});

/** Writes a Relay folder. The entry file is a placeholder: tests hand the real object in through `importer`. */
export async function writeRelayFolder(relaysDir: string, folder: string, manifest: unknown, entry = 'Tools/Relay.ts'): Promise<string> {
	const dir = join(relaysDir, folder);
	await mkdir(join(dir, 'Tools'), { recursive: true });
	await writeFile(join(dir, 'relay.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2));
	await writeFile(join(dir, entry), 'export default {};\n');
	return dir;
}

/** A Relay held in memory: tests push messages in and read the replies out. */
export class FakeRelay implements Relay {
	/** What was sent back. `text` is what was written; `stamp` is the time line Relayer put above it, kept apart so tests can read both. */
	readonly replies: { to: ReplyTarget; text: string; stamp: string | null }[] = [];
	workingCalls = 0;
	listeners = 0;
	private deliver: Deliver | null = null;
	private ready: (() => void) | null = null;
	private readonly listening = new Promise<void>((r) => (this.ready = r));
	private counter = 0;

	async receive(ctx: RelayContext, deliver: Deliver): Promise<void> {
		this.deliver = deliver;
		this.listeners++;
		this.ready?.();
		await new Promise<void>((resolve) => (ctx.signal.aborted ? resolve() : ctx.signal.addEventListener('abort', () => resolve(), { once: true })));
	}
	async reply(_ctx: RelayContext, to: ReplyTarget, text: string): Promise<void> {
		this.replies.push({ to, ...splitReplyStamp(text) });
	}
	/** Menus sent with buttons. A test that wants a Relay without buttons sets `offer` to undefined. */
	readonly offers: { to: ReplyTarget; text: string; choices: readonly (readonly Choice[])[] }[] = [];
	offer: Relay['offer'] = async (_ctx, to, text, choices) => {
		this.offers.push({ to, text, choices });
	};
	async pair(): Promise<{ text: string }> {
		return { text: 'Send the code to the pigeon.' };
	}
	async check(): Promise<{ ok: boolean; detail: string }> {
		return { ok: true, detail: 'the pigeon is in the loft' };
	}
	async working(): Promise<void> {
		this.workingCalls++;
	}
	message(senderId: string, text: string, conversation = `chat-${senderId}`): InboundMessage {
		return { id: String(++this.counter), sender: { id: senderId, name: `Sender ${senderId}` }, conversation, text, sentAt: new Date().toISOString() };
	}
	/** Pushes a message in as if it had arrived on the channel. */
	async push(senderId: string, text: string, conversation?: string): Promise<void> {
		await this.listening;
		await this.deliver!(this.message(senderId, text, conversation));
	}
	/** Waits until `count` replies have been sent. */
	async repliesReach(count: number, withinMs = 3000): Promise<void> {
		const until = Date.now() + withinMs;
		while (this.replies.length < count) {
			if (Date.now() > until) throw new Error(`expected ${count} replies, have ${this.replies.length}: ${JSON.stringify(this.replies)}`);
			await new Promise((r) => setTimeout(r, 5));
		}
	}
	async offersReach(count: number, withinMs = 2000): Promise<void> {
		const until = Date.now() + withinMs;
		while (this.offers.length < count) {
			if (Date.now() > until) throw new Error(`expected ${count} menus, have ${this.offers.length}`);
			await new Promise((r) => setTimeout(r, 5));
		}
	}
}

/** An assistant that answers at once and remembers what it was asked. */
export class FakeDriver implements AssistantDriver {
	readonly name = 'fake';
	readonly turns: AssistantTurn[] = [];
	fail: Error | null = null;
	/** How many times it was told to end its runs (when Relayer stops, and when a setting changes). */
	closes = 0;
	/** Left unset, the driver says nothing about starting up, so no start-up note is sent. A test sets it to get one. */
	isReady?: (resumeSessionId: string | null) => boolean;
	private n = 0;
	close(): void {
		this.closes++;
	}
	async available(): Promise<{ ok: boolean; detail: string }> {
		return { ok: true, detail: 'stand-in assistant' };
	}
	async ask(turn: AssistantTurn): Promise<AssistantAnswer> {
		this.turns.push(turn);
		if (this.fail) throw this.fail;
		return { text: `you said: ${splitStamp(turn.text).text}`, sessionId: turn.resumeSessionId ?? `session-${++this.n}` };
	}
}

/** A launchctl that only writes down what it was asked. `running` decides what "print" answers. */
export function fakeLaunchctl(state: { running: boolean } = { running: false }): { run: Launchctl; calls: string[][] } {
	const calls: string[][] = [];
	const run: Launchctl = async (args): Promise<CommandResult> => {
		calls.push([...args]);
		if (args[0] === 'bootstrap') state.running = true;
		if (args[0] === 'bootout') {
			const was = state.running;
			state.running = false;
			return { code: was ? 0 : 3, stdout: '', stderr: was ? '' : 'Boot-out failed: 3: No such process' };
		}
		if (args[0] === 'print') return state.running ? { code: 0, stdout: '\tstate = running\n\tpid = 4242\n', stderr: '' } : { code: 113, stdout: '', stderr: 'Could not find service' };
		return { code: 0, stdout: '', stderr: '' };
	};
	return { run, calls };
}
