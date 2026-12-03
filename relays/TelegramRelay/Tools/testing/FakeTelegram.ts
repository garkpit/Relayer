/**
 * A stand-in for Telegram's Bot API, for tests: a small local server that answers the handful of
 * methods the Relay uses. Tests queue messages "from" a user and read what the bot sent back.
 */
export interface SentMessage {
	readonly chat_id: string;
	readonly text: string;
	readonly reply_to: number | null;
	readonly message_id: number;
	/** What each button under the message sends back when tapped, row by row. Empty when there are none. */
	readonly buttons: string[][];
}

export class FakeTelegram {
	readonly sent: SentMessage[] = [];
	readonly typing: string[] = [];
	/** Messages the bot changed after sending them. */
	readonly edits: { message_id: number; text: string; buttons: string[][] }[] = [];
	/** The command menu the bot asked Telegram to show. */
	commands: { command: string; description: string }[] = [];
	callbackAnswers = 0;
	/** Set to make the next this-many sendMessage calls fail the way Telegram does when its own servers are in trouble. */
	failSends = 0;
	/** Set to make the next this-many sendMessage calls never answer, like a connection that has quietly died. */
	hangSends = 0;
	/** Set to make every call fail the way Telegram does for a bad token. */
	rejectToken = false;
	webhookUrl = '';
	private updates: unknown[] = [];
	private updateId = 100;
	private messageId = 0;
	private server: ReturnType<typeof Bun.serve> | null = null;
	polls = 0;

	constructor(private readonly token = 'TEST:made-up-token') {}

	get apiRoot(): string {
		return `http://127.0.0.1:${this.server!.port}`;
	}

	start(): this {
		this.server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => this.handle(req) });
		return this;
	}

	async stop(): Promise<void> {
		await this.server?.stop(true);
	}

	/** Queues a private text message from a user, as Telegram would deliver it. Returns its message id. */
	userSays(userId: number, text: string, firstName = 'Test'): number {
		const message_id = ++this.messageId;
		this.updates.push({ update_id: ++this.updateId, message: { message_id, date: Math.floor(Date.now() / 1000), text, from: { id: userId, is_bot: false, first_name: firstName }, chat: { id: userId, type: 'private', first_name: firstName } } });
		return message_id;
	}

	/** Queues a tap on a button under one of the bot's messages. `data` is what that button sends back. */
	userTaps(userId: number, messageId: number, data: string, firstName = 'Test'): void {
		this.updates.push({ update_id: ++this.updateId, callback_query: { id: String(this.updateId), chat_instance: '1', data, from: { id: userId, is_bot: false, first_name: firstName }, message: { message_id: messageId, date: Math.floor(Date.now() / 1000), text: 'menu', from: { id: 42, is_bot: true, first_name: 'Test Bot' }, chat: { id: userId, type: 'private', first_name: firstName } } } });
	}

	async editsReach(count: number, withinMs = 5000): Promise<void> {
		const until = Date.now() + withinMs;
		while (this.edits.length < count) {
			if (Date.now() > until) throw new Error(`expected ${count} edited messages, have ${this.edits.length}`);
			await new Promise((r) => setTimeout(r, 10));
		}
	}

	/** Queues a message in a group chat, which the Relay must ignore. */
	groupSays(userId: number, text: string): void {
		this.updates.push({ update_id: ++this.updateId, message: { message_id: ++this.messageId, date: Math.floor(Date.now() / 1000), text, from: { id: userId, is_bot: false, first_name: 'Test' }, chat: { id: -500, type: 'group', title: 'A group' } } });
	}

	async sentReach(count: number, withinMs = 5000): Promise<void> {
		const until = Date.now() + withinMs;
		while (this.sent.length < count) {
			if (Date.now() > until) throw new Error(`expected ${count} messages from the bot, have ${this.sent.length}: ${JSON.stringify(this.sent)}`);
			await new Promise((r) => setTimeout(r, 10));
		}
	}

	private async handle(req: Request): Promise<Response> {
		const url = new URL(req.url);
		const m = /^\/bot([^/]+)\/(\w+)$/.exec(url.pathname);
		const ok = (result: unknown) => Response.json({ ok: true, result });
		if (!m) return Response.json({ ok: false, error_code: 404, description: 'Not Found' }, { status: 404 });
		if (this.rejectToken || decodeURIComponent(m[1]!) !== this.token) return Response.json({ ok: false, error_code: 401, description: 'Unauthorized' }, { status: 401 });
		const body = (req.method === 'POST' ? await req.json().catch(() => ({})) : {}) as Record<string, unknown>;
		switch (m[2]) {
			case 'getMe':
				return ok({ id: 42, is_bot: true, first_name: 'Test Bot', username: 'relayer_test_bot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false });
			case 'getWebhookInfo':
				return ok({ url: this.webhookUrl, has_custom_certificate: false, pending_update_count: 0 });
			case 'deleteWebhook':
				return ok(true);
			case 'getUpdates': {
				this.polls++;
				const offset = typeof body.offset === 'number' ? body.offset : 0;
				this.updates = this.updates.filter((u) => (u as { update_id: number }).update_id >= offset);
				if (this.updates.length === 0) await new Promise((r) => setTimeout(r, 25));
				return ok(this.updates);
			}
			case 'sendMessage': {
				if (this.hangSends > 0) {
					this.hangSends--;
					await new Promise((r) => setTimeout(r, 3_000));
					return Response.json({ ok: false, error_code: 504, description: 'Gateway Timeout' }, { status: 504 });
				}
				if (this.failSends > 0) {
					this.failSends--;
					return Response.json({ ok: false, error_code: 502, description: 'Bad Gateway' }, { status: 502 });
				}
				const reply = (body.reply_parameters as { message_id?: number } | undefined)?.message_id ?? null;
				const text = String(body.text);
				if (text.length > 4096) return Response.json({ ok: false, error_code: 400, description: 'Bad Request: message is too long' }, { status: 400 });
				const message_id = ++this.messageId;
				this.sent.push({ chat_id: String(body.chat_id), text, reply_to: reply, message_id, buttons: buttonsOf(body.reply_markup) });
				return ok({ message_id, date: Math.floor(Date.now() / 1000), text, chat: { id: body.chat_id, type: 'private' } });
			}
			case 'editMessageText': {
				const message_id = Number(body.message_id);
				const before = [...this.edits].reverse().find((e) => e.message_id === message_id) ?? this.sent.find((m) => m.message_id === message_id);
				const buttons = buttonsOf(body.reply_markup);
				if (before && before.text === String(body.text) && JSON.stringify(before.buttons) === JSON.stringify(buttons)) return Response.json({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' }, { status: 400 });
				this.edits.push({ message_id, text: String(body.text), buttons });
				return ok({ message_id, date: Math.floor(Date.now() / 1000), text: body.text, chat: { id: body.chat_id, type: 'private' } });
			}
			case 'answerCallbackQuery':
				this.callbackAnswers++;
				return ok(true);
			case 'setMyCommands':
				this.commands = body.commands as { command: string; description: string }[];
				return ok(true);
			case 'sendChatAction':
				this.typing.push(String(body.chat_id));
				return ok(true);
			default:
				return Response.json({ ok: false, error_code: 404, description: `Not Found: method ${m[2]}` }, { status: 404 });
		}
	}
}

function buttonsOf(markup: unknown): string[][] {
	const rows = (markup as { inline_keyboard?: { callback_data?: string }[][] } | undefined)?.inline_keyboard ?? [];
	return rows.map((row) => row.map((b) => String(b.callback_data)));
}
