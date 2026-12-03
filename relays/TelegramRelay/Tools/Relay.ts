/**
 * The Telegram Relay: private text messages to your own bot go in, text replies come out.
 *
 * It listens by long-polling, which means it asks Telegram for new messages over an outgoing connection
 * and opens no port on this computer. It passes every private text message to Relayer, which decides who
 * is allowed. Group chats, photos and voice notes are ignored in this version.
 *
 * It can also show choices as buttons under a message (Telegram calls this an inline keyboard). A tap on
 * a button is passed to Relayer as a message from the person who tapped, so Relayer checks it like any other.
 *
 * Ported from the Telegram module LifeOS shipped up to version 7.1.1 (see vendor/pulse-telegram in the
 * Relayer repository): the same library (grammY), the same long-poll, the same 4096-character split.
 * The types are imported as types only, so the one package this file needs at run time is grammY.
 */
import { Api, Bot, GrammyError, HttpError } from 'grammy';
import type { Choice, Deliver, PairingInstructions, Relay, RelayCheck, RelayContext, ReplyTarget } from '@garkpit/relayer-core/spec';
import { splitText } from './SplitText.ts';

const TOKEN = 'RELAYER_TELEGRAM_BOT_TOKEN';
const API_ROOT = 'RELAYER_TELEGRAM_API_ROOT';

/** Marks a message id as a tap on a button under the bot's message with that number. */
const TAP = 'tap:';
/** The commands Telegram lists in the menu beside the message box. */
const COMMANDS = [{ command: 'settings', description: 'See and change how the assistant answers' }];

const clientOptions = (ctx: RelayContext) => (ctx.secrets[API_ROOT] ? { client: { apiRoot: ctx.secrets[API_ROOT] } } : {});
const api = (ctx: RelayContext): Api => new Api(ctx.secrets[TOKEN]!, clientOptions(ctx).client);

/** A plain line for anything Telegram or the network says no to, with the token kept out of it. */
function explain(err: unknown, ctx: RelayContext): string {
	const token = ctx.secrets[TOKEN] ?? '';
	let text: string;
	if (err instanceof GrammyError) {
		if (err.error_code === 401) text = `Telegram rejected the bot token. Copy it again from @BotFather into ${TOKEN}.`;
		else if (err.error_code === 409) text = 'Another program is already listening on this bot. A Telegram bot can be listened to by one program at a time: stop the other one, or make a new bot for Relayer with @BotFather.';
		else text = `Telegram answered ${err.error_code}: ${err.description}`;
	} else if (err instanceof HttpError) text = `Telegram could not be reached (${err.message}).`;
	else text = err instanceof Error ? err.message : String(err);
	return token ? text.split(token).join('[token]') : text;
}

/** How long one try at sending may take. An object so a test can shorten it. */
export const tuning = { sendTimeoutMs: 8_000 };
/** How long to wait before each further try at sending, when the network or Telegram's servers fail. */
const RETRY_AFTER_MS = [500, 2_000];

/**
 * Sends, trying again when the request never got through or Telegram's own servers failed (a 5xx answer).
 * An answer the assistant took seconds to write should not be lost to one dropped connection. A refusal
 * (bad token, message too long) is not tried again: it would be refused again.
 */
/** grammY describes its stop signal with an older library's type; the built-in signal works, so it is passed as that. */
type SendSignal = Parameters<Api['sendMessage']>[3];
const timeLimit = (): SendSignal => AbortSignal.timeout(tuning.sendTimeoutMs) as unknown as SendSignal;

async function withRetry<T>(ctx: RelayContext, send: (signal: SendSignal) => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			// A connection that has quietly died can hang for a minute before it fails. Give up on a try after a few seconds instead.
			return await send(timeLimit());
		} catch (err) {
			const passing = err instanceof HttpError || (err instanceof GrammyError && err.error_code >= 500);
			const wait = RETRY_AFTER_MS[attempt];
			if (!passing || wait === undefined || ctx.signal.aborted) throw err;
			ctx.log.warn('sending failed, trying again', { error: explain(err, ctx), attempt: attempt + 1 });
			await new Promise((done) => setTimeout(done, wait));
		}
	}
}

const relay: Relay = {
	async receive(ctx: RelayContext, deliver: Deliver): Promise<void> {
		const bot = new Bot(ctx.secrets[TOKEN]!, clientOptions(ctx));
		bot.on('message:text', async (c) => {
			if (c.chat.type !== 'private') return;
			const name = [c.from.first_name, c.from.last_name].filter(Boolean).join(' ') || c.from.username;
			await deliver({
				id: String(c.msg.message_id),
				sender: { id: String(c.from.id), ...(name ? { name } : {}) },
				conversation: String(c.chat.id),
				text: c.msg.text,
				sentAt: new Date(c.msg.date * 1000).toISOString()
			});
		});
		// A tap on a button under one of the bot's own messages. The id says which message it was under, so the
		// answer can replace that message instead of adding another one below it.
		bot.on('callback_query:data', async (c) => {
			await c.answerCallbackQuery().catch(() => undefined);
			const under = c.callbackQuery.message;
			if (!under || under.chat.type !== 'private') return;
			const name = [c.from.first_name, c.from.last_name].filter(Boolean).join(' ') || c.from.username;
			await deliver({
				id: `${TAP}${under.message_id}`,
				sender: { id: String(c.from.id), ...(name ? { name } : {}) },
				conversation: String(under.chat.id),
				text: c.callbackQuery.data,
				sentAt: new Date().toISOString()
			});
		});
		bot.catch((err) => ctx.log.error('a message could not be taken in', { error: explain(err.error, ctx) }));
		// Stopping tells Telegram which messages were taken, so the next start does not get them again.
		let stopping: Promise<void> | null = null;
		const stop = () => {
			stopping ??= bot.stop().catch((err) => ctx.log.warn('could not tell Telegram where listening stopped', { error: explain(err, ctx) }));
		};
		ctx.signal.addEventListener('abort', stop, { once: true });
		try {
			if (ctx.signal.aborted) return;
			// Resolves when bot.stop() is called; throws if Telegram refuses the token or another program is listening.
			await bot.start({
				allowed_updates: ['message', 'callback_query'],
				onStart: (me) => {
					ctx.log.info(`listening as @${me.username}`);
					// Puts /settings in the menu Telegram shows beside the message box. Listening works without it.
					void bot.api.setMyCommands(COMMANDS).catch((err) => ctx.log.warn('could not set the command menu', { error: explain(err, ctx) }));
				}
			});
		} catch (err) {
			throw new Error(explain(err, ctx));
		} finally {
			ctx.signal.removeEventListener('abort', stop);
			if (stopping) await stopping;
		}
	},

	async reply(ctx: RelayContext, to: ReplyTarget, text: string): Promise<void> {
		const telegram = api(ctx);
		const pieces = splitText(text);
		try {
			for (const [i, piece] of pieces.entries()) {
				const quote = i === 0 && to.inReplyTo && /^\d+$/.test(to.inReplyTo) ? { reply_parameters: { message_id: Number(to.inReplyTo), allow_sending_without_reply: true } } : {};
				await withRetry(ctx, (signal) => telegram.sendMessage(to.conversation, piece, { link_preview_options: { is_disabled: true }, ...quote }, signal));
			}
		} catch (err) {
			throw new Error(explain(err, ctx));
		}
	},

	async offer(ctx: RelayContext, to: ReplyTarget, text: string, choices: readonly (readonly Choice[])[]): Promise<void> {
		const telegram = api(ctx);
		const reply_markup = { inline_keyboard: choices.map((row) => row.map((c) => ({ text: c.label, callback_data: c.send }))) };
		const tapped = to.inReplyTo?.startsWith(TAP) ? Number(to.inReplyTo.slice(TAP.length)) : null;
		try {
			// Answering a tap: change the message the button was under, so a menu stays one message.
			if (tapped !== null) {
				try {
					await telegram.editMessageText(to.conversation, tapped, text, { reply_markup, link_preview_options: { is_disabled: true } }, timeLimit());
					return;
				} catch (err) {
					// The same choice tapped twice changes nothing, and Telegram says so with an error. Anything else: send it fresh.
					if (err instanceof GrammyError && err.description.includes('message is not modified')) return;
				}
			}
			await withRetry(ctx, (signal) => telegram.sendMessage(to.conversation, text, { reply_markup, link_preview_options: { is_disabled: true } }, signal));
		} catch (err) {
			throw new Error(explain(err, ctx));
		}
	},

	async pair(ctx: RelayContext): Promise<PairingInstructions> {
		try {
			const me = await api(ctx).getMe();
			return { text: `Open Telegram, find your bot @${me.username}, and send it the code as a message.` };
		} catch (err) {
			throw new Error(explain(err, ctx));
		}
	},

	async check(ctx: RelayContext): Promise<RelayCheck> {
		try {
			const telegram = api(ctx);
			const me = await telegram.getMe();
			const hook = await telegram.getWebhookInfo();
			if (hook.url) return { ok: false, detail: `@${me.username} has a webhook set, so Telegram sends its messages elsewhere and Relayer would hear nothing. Use a bot that belongs to Relayer alone.` };
			return { ok: true, detail: `reaches Telegram as @${me.username}` };
		} catch (err) {
			return { ok: false, detail: explain(err, ctx) };
		}
	},

	async working(ctx: RelayContext, to: ReplyTarget): Promise<void> {
		await api(ctx).sendChatAction(to.conversation, 'typing');
	}
};

export default relay;
