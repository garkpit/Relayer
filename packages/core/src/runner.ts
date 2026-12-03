/**
 * What `relayer start` runs: every installed Relay listening at once, each message handed to the
 * mediator. This file is a door, so it decides nothing. It keeps messages from one conversation in
 * order, starts a Relay's listener again if it breaks, and stops cleanly when asked.
 */
import type { MediatorPort, RequestContext } from '@garkpit/mediator';
import { errorCode, SenderRefusedError } from './errors.ts';
import { HandleMessageCommandRequestDto } from './features/handle-message/HandleMessageCommandRequestDto.ts';
import type { RelayHost } from './host.ts';
import type { InboundMessage } from './spec.ts';

export interface RunnerOptions {
	/** How long to wait before starting a broken listener again; doubles each time up to `maxRestartMs`. */
	readonly restartMs?: number;
	readonly maxRestartMs?: number;
	/** Listen on these Relays only. Left out, every installed Relay. */
	readonly only?: readonly string[];
	/** Called once a Relay's listener has been started. */
	readonly onListening?: (relay: string) => void;
}

export interface RunReport {
	readonly started: readonly string[];
	/** Relays that could not be started at all, with why. */
	readonly failed: readonly { relay: string; reason: string }[];
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) return resolve();
		const timer = setTimeout(done, ms);
		function done() {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		}
		signal.addEventListener('abort', done, { once: true });
	});
}

/** Runs until `host.stop()` is called. Resolves once every listener has returned and every message in hand is finished. */
export async function runRelays(host: RelayHost, mediator: MediatorPort, opts: RunnerOptions = {}): Promise<RunReport> {
	const log = host.logFor('relayer');
	const restartMs = opts.restartMs ?? 3_000;
	const maxRestartMs = opts.maxRestartMs ?? 60_000;
	const names = (await host.discover()).flatMap((r) => (r.ok ? [r.manifest.name] : [])).filter((n) => !opts.only || opts.only.includes(n));
	const started: string[] = [];
	const failed: { relay: string; reason: string }[] = [];
	const inHand = new Set<Promise<void>>();
	/** The last piece of work per conversation; the next message in that conversation waits for it. */
	const tails = new Map<string, Promise<void>>();

	const handle = async (relay: string, message: InboundMessage): Promise<void> => {
		const ctx: RequestContext = { actor: `${relay}:${message.sender.id}`, correlationId: `${relay}:${message.conversation}:${message.id}` };
		try {
			const res = await mediator.send(new HandleMessageCommandRequestDto(relay, message), ctx);
			log.info(res.outcome === 'paired' ? 'sender paired' : res.outcome === 'settings' ? 'settings command answered' : 'message answered', { relay, senderId: message.sender.id, ...(res.assistantMs === null ? {} : { assistantMs: res.assistantMs }) });
		} catch (err) {
			if (err instanceof SenderRefusedError) log.warn('message refused', { relay, senderId: message.sender.id, senderName: message.sender.name ?? null, why: err.why });
			else log.error('message failed', { relay, senderId: message.sender.id, code: errorCode(err), error: err instanceof Error ? err.message : String(err) });
		}
	};

	const listen = async (name: string): Promise<void> => {
		let loaded;
		try {
			loaded = await host.load(name);
		} catch (err) {
			failed.push({ relay: name, reason: (err as Error).message });
			log.error('relay not started', { relay: name, error: (err as Error).message });
			return;
		}
		started.push(name);
		const deliver = async (message: InboundMessage): Promise<void> => {
			const key = `${name}:${message.conversation}`;
			const work = (tails.get(key) ?? Promise.resolve()).then(() => handle(name, message));
			tails.set(key, work);
			inHand.add(work);
			void work.finally(() => {
				inHand.delete(work);
				if (tails.get(key) === work) tails.delete(key);
			});
		};
		let wait = restartMs;
		while (!host.signal.aborted) {
			const began = Date.now();
			try {
				log.info('listening', { relay: name });
				opts.onListening?.(name);
				await loaded.relay.receive(loaded.ctx, deliver);
				if (!host.signal.aborted) log.warn('listener returned early; starting it again', { relay: name });
			} catch (err) {
				if (host.signal.aborted) break;
				log.error('listener broke; starting it again', { relay: name, inSeconds: Math.round(wait / 1000), error: err instanceof Error ? err.message : String(err) });
			}
			if (host.signal.aborted) break;
			// A listener that ran for a good while before breaking starts again promptly.
			if (Date.now() - began > maxRestartMs) wait = restartMs;
			await sleep(wait, host.signal);
			wait = Math.min(wait * 2, maxRestartMs);
		}
	};

	await Promise.all(names.map(listen));
	await Promise.allSettled([...inHand]);
	return { started, failed };
}
