/**
 * Pairing: how an account on a channel is proved to belong to the person running Relayer.
 *
 * `relayer pair <relay>` makes a short code and shows it on this computer. The person sends that code to
 * the Relay from their own account. The first message carrying the right code, before it runs out, pairs
 * that sender. Only the code's hash is stored, a code works once, and a sender who guesses wrong five
 * times is ignored until a new code is made. Until a sender is paired, nothing they send reaches the assistant.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { inTurn, readJson, writeJson } from './json-file.ts';
import type { RelaySender } from './spec.ts';

export const PAIRING_MINUTES = 10;
export const MAX_WRONG_CODES = 5;
/** No 0/O, 1/I/L: the code is read off one screen and typed on another. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

export interface PairedSender {
	readonly id: string;
	readonly name: string | null;
	readonly pairedAt: string;
}

interface PendingPairing {
	readonly codeHash: string;
	readonly expiresAt: string;
	readonly wrong: Record<string, number>;
}

interface PairingFile {
	readonly paired: readonly PairedSender[];
	readonly pending: PendingPairing | null;
}

const EMPTY: PairingFile = { paired: [], pending: null };

export function newPairingCode(): string {
	let code = '';
	for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
	return code;
}

/** What a person typed, made comparable: spaces and hyphens dropped, upper case. */
export const normaliseCode = (text: string): string => text.replace(/[\s-]+/g, '').toUpperCase();

const hashCode = (code: string): string => createHash('sha256').update(`relayer-pairing:${normaliseCode(code)}`).digest('hex');

function sameHash(a: string, b: string): boolean {
	const x = Buffer.from(a, 'hex');
	const y = Buffer.from(b, 'hex');
	return x.length === y.length && timingSafeEqual(x, y);
}

export type PairingAttempt = 'paired' | 'wrong-code' | 'no-code-waiting' | 'too-many-tries';

export class PairingStore {
	constructor(
		private readonly stateDir: string,
		private readonly now: () => Date = () => new Date()
	) {}

	private get path(): string {
		return join(this.stateDir, 'pairing.json');
	}

	private async load(): Promise<PairingFile> {
		const file = await readJson<PairingFile>(this.path, EMPTY);
		return { paired: file.paired ?? [], pending: file.pending ?? null };
	}

	async paired(): Promise<readonly PairedSender[]> {
		return (await this.load()).paired;
	}

	async isPaired(senderId: string): Promise<boolean> {
		return (await this.load()).paired.some((p) => p.id === senderId);
	}

	/** True while a code is waiting to be used. */
	async codeWaiting(): Promise<boolean> {
		const { pending } = await this.load();
		return pending !== null && new Date(pending.expiresAt) > this.now();
	}

	/** Makes a new code, replacing any earlier one, and returns it for showing once. */
	begin(): Promise<{ code: string; expiresAt: string }> {
		return inTurn(this.path, () => this.beginNow());
	}

	private async beginNow(): Promise<{ code: string; expiresAt: string }> {
		const file = await this.load();
		const code = newPairingCode();
		const expiresAt = new Date(this.now().getTime() + PAIRING_MINUTES * 60_000).toISOString();
		await writeJson(this.path, { paired: file.paired, pending: { codeHash: hashCode(code), expiresAt, wrong: {} } } satisfies PairingFile);
		return { code, expiresAt };
	}

	/** An unpaired sender's message, tried as a pairing code. */
	attempt(sender: RelaySender, text: string): Promise<PairingAttempt> {
		return inTurn(this.path, () => this.attemptNow(sender, text));
	}

	private async attemptNow(sender: RelaySender, text: string): Promise<PairingAttempt> {
		const file = await this.load();
		const pending = file.pending;
		if (!pending || new Date(pending.expiresAt) <= this.now()) return 'no-code-waiting';
		if ((pending.wrong[sender.id] ?? 0) >= MAX_WRONG_CODES) return 'too-many-tries';
		if (!sameHash(hashCode(text), pending.codeHash)) {
			await writeJson(this.path, { paired: file.paired, pending: { ...pending, wrong: { ...pending.wrong, [sender.id]: (pending.wrong[sender.id] ?? 0) + 1 } } } satisfies PairingFile);
			return 'wrong-code';
		}
		const entry: PairedSender = { id: sender.id, name: sender.name ?? null, pairedAt: this.now().toISOString() };
		await writeJson(this.path, { paired: [...file.paired.filter((p) => p.id !== sender.id), entry], pending: null } satisfies PairingFile);
		return 'paired';
	}

	/** Removes a pairing. Returns false when that sender was not paired. */
	unpair(senderId: string): Promise<boolean> {
		return inTurn(this.path, () => this.unpairNow(senderId));
	}

	private async unpairNow(senderId: string): Promise<boolean> {
		const file = await this.load();
		if (!file.paired.some((p) => p.id === senderId)) return false;
		await writeJson(this.path, { paired: file.paired.filter((p) => p.id !== senderId), pending: file.pending } satisfies PairingFile);
		return true;
	}
}
