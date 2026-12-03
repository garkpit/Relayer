/** Remembers, per conversation, which assistant run to continue, so a chat keeps its thread until it goes quiet. */
import { join } from 'node:path';
import { inTurn, readJson, writeJson } from './json-file.ts';

interface SessionRecord {
	readonly sessionId: string;
	readonly lastAt: string;
	/** When the person's latest message in this conversation was sent. Kept even after the run has gone quiet. */
	readonly lastMessageAt?: string;
	/** When Relayer sent the assistant's latest reply in this conversation. */
	readonly lastReplyAt?: string;
}

export class SessionStore {
	constructor(
		private readonly stateDir: string,
		private readonly idleMinutes: number,
		private readonly now: () => Date = () => new Date()
	) {}

	private get path(): string {
		return join(this.stateDir, 'sessions.json');
	}

	/** The run to continue, or null when there is none or the conversation has been quiet too long. */
	async current(conversation: string): Promise<string | null> {
		const all = await readJson<Record<string, SessionRecord>>(this.path, {});
		const rec = all[conversation];
		if (!rec) return null;
		const idleMs = this.now().getTime() - new Date(rec.lastAt).getTime();
		return idleMs > this.idleMinutes * 60_000 ? null : rec.sessionId;
	}

	/** When the person's previous message in this conversation was sent, however long ago, or null if none is on record. */
	async lastMessageAt(conversation: string): Promise<Date | null> {
		const at = (await readJson<Record<string, SessionRecord>>(this.path, {}))[conversation]?.lastMessageAt;
		const date = at ? new Date(at) : null;
		return date && !Number.isNaN(date.getTime()) ? date : null;
	}

	/** When Relayer sent the assistant's latest reply in this conversation, or null if none is on record. */
	async lastReplyAt(conversation: string): Promise<Date | null> {
		const at = (await readJson<Record<string, SessionRecord>>(this.path, {}))[conversation]?.lastReplyAt;
		const date = at ? new Date(at) : null;
		return date && !Number.isNaN(date.getTime()) ? date : null;
	}

	remember(conversation: string, sessionId: string, messageAt?: Date): Promise<void> {
		return inTurn(this.path, async () => {
			const all = await readJson<Record<string, SessionRecord>>(this.path, {});
			const before = all[conversation];
			const lastMessageAt = messageAt?.toISOString() ?? before?.lastMessageAt;
			await writeJson(this.path, { ...all, [conversation]: { sessionId, lastAt: this.now().toISOString(), ...(lastMessageAt ? { lastMessageAt } : {}), ...(before?.lastReplyAt ? { lastReplyAt: before.lastReplyAt } : {}) } });
		});
	}

	/** Notes when a reply went out, so the next message can say how long the person took to answer it. */
	repliedAt(conversation: string, at: Date): Promise<void> {
		return inTurn(this.path, async () => {
			const all = await readJson<Record<string, SessionRecord>>(this.path, {});
			const before = all[conversation];
			if (!before) return;
			await writeJson(this.path, { ...all, [conversation]: { ...before, lastReplyAt: at.toISOString() } });
		});
	}

	forget(conversation: string): Promise<void> {
		return inTurn(this.path, async () => {
			const all = await readJson<Record<string, SessionRecord>>(this.path, {});
			if (!(conversation in all)) return;
			const { [conversation]: _gone, ...rest } = all;
			await writeJson(this.path, rest);
		});
	}
}
