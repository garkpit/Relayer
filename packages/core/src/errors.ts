/** Every way Relayer says no, each with a short code for logs and the audit trail, and a message that names the fix. */
import type { ManifestProblem } from './manifest.ts';
import type { SecretSpec } from './spec.ts';

export abstract class RelayerError extends Error {
	abstract readonly code: string;
	constructor(message: string) {
		super(message);
		this.name = new.target.name;
	}
}

export class RelayNotFoundError extends RelayerError {
	readonly code = 'relay-not-found';
	constructor(
		public readonly wanted: string,
		public readonly known: readonly string[]
	) {
		super(known.length ? `There is no Relay called "${wanted}". Installed: ${known.join(', ')}.` : `There is no Relay called "${wanted}", and none are installed. See "relayer help list" for where Relays are looked for.`);
	}
}

export class ManifestInvalidError extends RelayerError {
	readonly code = 'manifest-invalid';
	constructor(
		public readonly dir: string,
		public readonly problems: readonly ManifestProblem[]
	) {
		super(`The Relay in ${dir} has a relay.json that does not pass:\n${problems.map((p) => `  ${p.field} ${p.message}`).join('\n')}`);
	}
}

export class SecretsMissingError extends RelayerError {
	readonly code = 'secrets-missing';
	constructor(
		public readonly relay: string,
		public readonly missing: readonly SecretSpec[],
		public readonly secretsFile: string
	) {
		super(`The ${relay} Relay needs ${missing.length === 1 ? 'a secret that is' : 'secrets that are'} not set:\n${missing.map((s) => `  ${s.name}: ${s.description}`).join('\n')}\nAdd ${missing.length === 1 ? 'it' : 'them'} as NAME=value lines to ${secretsFile}`);
	}
}

/** A sender who is not paired. Nothing is sent back to them. */
export class SenderRefusedError extends RelayerError {
	readonly code = 'refused';
	constructor(
		public readonly relay: string,
		public readonly senderId: string,
		public readonly why: 'not-paired' | 'wrong-code' | 'too-many-tries'
	) {
		super(`Refused a message on ${relay} from sender ${senderId}: ${why === 'not-paired' ? 'not paired' : why === 'wrong-code' ? 'not paired, and the pairing code was wrong' : 'not paired, and too many wrong pairing codes'}.`);
	}
}

/** A `/set` command that names no setting, or a choice the setting does not have. The message is sent back to the person. */
export class ChatSettingRefusedError extends RelayerError {
	readonly code = 'setting-refused';
}

export class PairingRefusedError extends RelayerError {
	readonly code: string;
	constructor(public readonly why: 'wrong-code' | 'no-code-waiting' | 'too-many-tries') {
		super(why === 'wrong-code' ? 'The pairing code was wrong.' : why === 'no-code-waiting' ? 'No pairing code is waiting.' : 'Too many wrong pairing codes from this sender.');
		this.code = `pairing-${why}`;
	}
}

export class NotPairedError extends RelayerError {
	readonly code = 'not-paired';
	constructor(relay: string, senderId: string) {
		super(`Sender ${senderId} is not paired on ${relay}. See who is with "relayer pair ${relay} --list".`);
	}
}

export class ServiceError extends RelayerError {
	readonly code = 'service';
}

export class UnsupportedPlatformError extends RelayerError {
	readonly code = 'unsupported-platform';
	constructor(platform: string) {
		super(`Running Relayer in the background is set up through launchd, which only macOS has (this is ${platform}). Run "relayer start" under your own service manager instead.`);
	}
}

/** The short code for any error, for the audit trail. */
export function errorCode(error: unknown): string {
	if (error instanceof RelayerError) return error.code;
	if (error instanceof Error && 'kind' in error && typeof error.kind === 'string') return `assistant-${error.kind}`;
	if (error instanceof Error) return error.name;
	return 'error';
}
