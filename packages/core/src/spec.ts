/**
 * The Relay contract: what a message channel has to provide so Relayer can run it.
 *
 * A Relay is a folder holding a `relay.json` manifest, a `Setup.md` and one entry module whose default
 * export satisfies `Relay` below. This file has no imports, so a Relay may copy these types or import
 * them as types only; nothing here exists at run time. SPEC.md is the prose version.
 */

/** The version of this contract. A manifest's `relay` field must equal it. */
export const RELAY_SPEC_VERSION = 1;

/** Who sent a message. `id` is the channel's own stable account id (a Telegram user id, a phone number). */
export interface RelaySender {
	readonly id: string;
	/** A name to show in logs and at pairing. Never used to decide who is allowed. */
	readonly name?: string;
}

/** One text message that arrived on the channel. */
export interface InboundMessage {
	/** The channel's id for this message, unique within the conversation. */
	readonly id: string;
	readonly sender: RelaySender;
	/** Where a reply goes: the channel's id for the chat, thread or number the message came from. */
	readonly conversation: string;
	readonly text: string;
	/** When the channel says it was sent, ISO 8601. */
	readonly sentAt: string;
}

/** Where a reply goes. */
export interface ReplyTarget {
	readonly conversation: string;
	/** The inbound message being answered, when the channel can show a reply as a quote. */
	readonly inReplyTo?: string;
}

/** One choice shown under a message, on a channel that can show buttons. */
export interface Choice {
	/** What the button says. */
	readonly label: string;
	/** The text that must come back as a message from the person when they choose it. At most 64 characters. */
	readonly send: string;
}

export interface RelayLog {
	info(message: string, data?: Record<string, unknown>): void;
	warn(message: string, data?: Record<string, unknown>): void;
	error(message: string, data?: Record<string, unknown>): void;
}

/** What Relayer hands a Relay on every call. */
export interface RelayContext {
	/** The secrets the manifest declared, by name. A secret the manifest did not declare is never here. */
	readonly secrets: Readonly<Record<string, string>>;
	/** A folder that belongs to this Relay alone, for anything it must remember between runs. */
	readonly stateDir: string;
	readonly log: RelayLog;
	/** Aborted when Relayer is stopping. `receive` must return soon after. */
	readonly signal: AbortSignal;
}

/** What the person does to prove an account is theirs: where to send the pairing code. */
export interface PairingInstructions {
	/** One or two plain sentences, e.g. "Open Telegram and send the code to @my_bot." */
	readonly text: string;
}

/** The answer to "can this Relay reach its service right now?", shown by `relayer doctor`. */
export interface RelayCheck {
	readonly ok: boolean;
	/** One plain line: what was reached, or what is wrong and how to fix it. */
	readonly detail: string;
}

/** Hands one inbound message to Relayer. Resolves once Relayer has taken it, not when it is answered. */
export type Deliver = (message: InboundMessage) => Promise<void>;

/**
 * The three functions every Relay has (`receive`, `reply`, `pair`) and two it may have.
 *
 * A Relay moves text and nothing else. It never decides who is allowed, never runs the assistant and
 * never stores pairings: Relayer does those once, the same way for every channel.
 */
export interface Relay {
	/**
	 * Listens for messages and passes each one to `deliver`, every sender included (Relayer refuses the
	 * unpaired ones). Runs until `ctx.signal` aborts, then returns. Throwing means the channel is broken;
	 * Relayer logs it and starts `receive` again after a pause.
	 */
	receive(ctx: RelayContext, deliver: Deliver): Promise<void>;
	/** Sends `text` to the conversation. Splitting text that is too long for the channel is the Relay's job. */
	reply(ctx: RelayContext, to: ReplyTarget, text: string): Promise<void>;
	/** Says where the person sends their pairing code. Relayer makes the code and checks it. */
	pair(ctx: RelayContext): Promise<PairingInstructions>;
	/** Optional: a quick live check that the service answers and the secrets work. */
	check?(ctx: RelayContext): Promise<RelayCheck>;
	/** Optional: shows "working on it" in the conversation (a typing indicator). Called every few seconds while the assistant runs. */
	working?(ctx: RelayContext, to: ReplyTarget): Promise<void>;
	/**
	 * Optional: sends `text` with rows of choices under it (buttons). When the person chooses one, the Relay
	 * passes `deliver` a message from them whose `text` is that choice's `send`, exactly as if they had typed
	 * it. Relayer uses this for its settings menu; a Relay without it gets the same menu as plain text.
	 */
	offer?(ctx: RelayContext, to: ReplyTarget, text: string, choices: readonly (readonly Choice[])[]): Promise<void>;
}

/** Lets an entry module be written as `export default defineRelay({ … })` and checked by the compiler. */
export function defineRelay(relay: Relay): Relay {
	return relay;
}

/** How messages reach the Relay. Shown to the person; it tells them whether a port is opened. */
export const TRANSPORTS = ['long-poll', 'webhook', 'socket', 'local'] as const;
export type Transport = (typeof TRANSPORTS)[number];

/** One secret a Relay needs, as the manifest declares it. */
export interface SecretSpec {
	/** Upper-case name, e.g. `TELEGRAM_BOT_TOKEN`. */
	readonly name: string;
	/** What it is and where the person gets it. */
	readonly description: string;
	readonly required: boolean;
}

/** What a Relay says it touches. Shown before it is first started; declared, not enforced. */
export interface PermissionSpec {
	/** Host names it calls out to. */
	readonly network: readonly string[];
	/** A local port it listens on, if any (webhook Relays). */
	readonly listen?: number;
}

/** `relay.json`, once it has passed the checker. */
export interface RelayManifest {
	readonly relay: typeof RELAY_SPEC_VERSION;
	/** The Relay's id: lower-case letters, digits and hyphens, e.g. `telegram`. */
	readonly name: string;
	readonly version: string;
	/** The name people read, e.g. `Telegram`. */
	readonly title: string;
	readonly description: string;
	readonly transport: Transport;
	/** The entry module, relative to the Relay's folder. */
	readonly entry: string;
	readonly secrets: readonly SecretSpec[];
	readonly permissions: PermissionSpec;
}
