import type { Handler } from '@garkpit/mediator';
import { AssistantError, type AssistantAnswer } from '../../assistant.ts';
import { detailMenu, findSetting, overviewMenu, parseChatCommand, startNote, type ChatCommand, type Menu } from '../../chat-settings.ts';
import { ChatSettingRefusedError, PairingRefusedError, SenderRefusedError } from '../../errors.ts';
import { PairingStore } from '../../pairing.ts';
import { SessionStore } from '../../sessions.ts';
import type { InboundMessage, Relay, RelayContext, ReplyTarget } from '../../spec.ts';
import { localTimeZone, stampMessage, stampReply } from '../../timestamp.ts';
import type { HandlerDeps } from '../deps.ts';
import { ChangeChatSettingCommandRequestDto } from '../change-chat-setting/ChangeChatSettingCommandRequestDto.ts';
import { TryPairingCommandRequestDto } from '../try-pairing/TryPairingCommandRequestDto.ts';
import type { HandleMessageCommandRequestDto } from './HandleMessageCommandRequestDto.ts';
import type { HandleMessageCommandResponseDto } from './HandleMessageCommandResponseDto.ts';

/** How often the Relay is asked to show "working on it" while the assistant runs. */
const WORKING_EVERY_MS = 4_000;

const SORRY: Record<AssistantError['kind'], string> = {
	'timed-out': 'Sorry, that took too long and I stopped. Try again, or ask for something smaller.',
	'not-installed': 'Sorry, I could not start the assistant on this computer. Run "relayer doctor" there to see why.',
	failed: 'Sorry, something went wrong while I was working on that. Run "relayer doctor" on the computer to see why.',
	'session-gone': 'Sorry, something went wrong while I was working on that. Please send it again.'
};

export class HandleMessageCommandHandler implements Handler<HandleMessageCommandRequestDto, HandleMessageCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: HandleMessageCommandRequestDto): Promise<HandleMessageCommandResponseDto> {
		const { message } = req;
		const { relay, ctx, manifest } = await this.deps.host.load(req.relay);
		const to: ReplyTarget = { conversation: message.conversation, inReplyTo: message.id };
		const pairing = new PairingStore(ctx.stateDir, this.deps.now);

		if (!(await pairing.isPaired(message.sender.id))) {
			// An unpaired sender gets one thing only: the chance to send the pairing code while one is waiting.
			// Anything else is refused without a word back, so a stranger learns nothing.
			if (!(await pairing.codeWaiting())) throw new SenderRefusedError(req.relay, message.sender.id, 'not-paired');
			try {
				await this.deps.mediator().send(new TryPairingCommandRequestDto(req.relay, message.sender, message.text));
			} catch (err) {
				if (err instanceof PairingRefusedError) throw new SenderRefusedError(req.relay, message.sender.id, err.why === 'too-many-tries' ? 'too-many-tries' : 'wrong-code');
				throw err;
			}
			await this.send(relay, ctx, to, `Paired. Messages you send here now go to your assistant through Relayer.`);
			return { outcome: 'paired', relay: req.relay, senderId: message.sender.id, assistantMs: null };
		}

		// A settings command is answered here, at once, and never reaches the assistant.
		const command = parseChatCommand(message.text);
		if (command) {
			await this.show(relay, ctx, command.kind === 'overview' && command.fresh ? { conversation: message.conversation } : to, await this.settingsMenu(command, req.relay, message.sender.id));
			return { outcome: 'settings', relay: req.relay, senderId: message.sender.id, assistantMs: null };
		}

		const sessions = new SessionStore(ctx.stateDir, this.deps.config.assistant.sessionIdleMinutes, this.deps.now);
		const resumeSessionId = await sessions.current(message.conversation);
		// If the assistant has to start up first, say so straight away, with the settings that will be used.
		if (this.deps.config.assistant.startNote && this.deps.driver.isReady && !this.deps.driver.isReady(resumeSessionId)) {
			await this.show(relay, ctx, { conversation: message.conversation }, startNote(this.deps.config.assistant)).catch(() => undefined);
		}
		const showWorking = () => void relay.working?.(ctx, to).catch(() => undefined);
		showWorking();
		const ticker = relay.working ? setInterval(showWorking, WORKING_EVERY_MS) : null;
		const started = performance.now();
		let answer: AssistantAnswer;
		try {
			answer = await this.ask(await this.stamped(message, sessions), manifest.title, message.conversation, resumeSessionId, sessions, ctx.signal);
		} catch (err) {
			if (err instanceof AssistantError && !ctx.signal.aborted) await this.send(relay, ctx, to, SORRY[err.kind]).catch(() => undefined);
			throw err;
		} finally {
			if (ticker) clearInterval(ticker);
		}
		await sessions.remember(message.conversation, answer.sessionId, this.sentAt(message));
		await sessions.repliedAt(message.conversation, await this.send(relay, ctx, to, answer.text));
		return { outcome: 'answered', relay: req.relay, senderId: message.sender.id, assistantMs: Math.round(performance.now() - started) };
	}

	/** When the channel says the message was sent; the time it arrived if the channel gave nothing usable. */
	private sentAt(message: InboundMessage): Date {
		const at = new Date(message.sentAt);
		return Number.isNaN(at.getTime()) ? this.deps.now() : at;
	}

	/** Sends a reply, under a line saying when it was sent, and returns that time. Every reply Relayer sends goes through here. */
	private async send(relay: Relay, ctx: RelayContext, to: ReplyTarget, text: string): Promise<Date> {
		const { replyTimestamps, timeZone } = this.deps.config.assistant;
		const at = this.deps.now();
		await relay.reply(ctx, to, replyTimestamps ? stampReply(text, at, timeZone ?? localTimeZone()) : text);
		return at;
	}

	/** Sends a menu: as buttons where the Relay can show them, as plain text with the commands to send where it cannot. */
	private async show(relay: Relay, ctx: RelayContext, to: ReplyTarget, menu: Menu): Promise<void> {
		if (relay.offer) await relay.offer(ctx, to, menu.text, menu.choices);
		else await relay.reply(ctx, to, menu.plain);
	}

	/** Works out the menu a settings command leads to, making the change first when it asks for one. */
	private async settingsMenu(command: ChatCommand, relay: string, senderId: string): Promise<Menu> {
		const config = this.deps.config.assistant;
		if (command.kind === 'overview') return overviewMenu(config);
		if (command.kind === 'help-set') return overviewMenu(config, 'To change a setting send, for example, /set model sonnet. Or choose one below.');
		if (command.kind === 'detail') {
			const setting = findSetting(command.name);
			return setting ? detailMenu(setting, config) : overviewMenu(config, `There is no setting called "${command.name}".`);
		}
		try {
			const changed = await this.deps.mediator().send(new ChangeChatSettingCommandRequestDto(relay, senderId, command.name, command.word));
			// Stay on that setting, with the tick moved, so the person sees the change where they made it.
			const setting = findSetting(command.name);
			const saved = `Saved: ${changed.title} is now ${changed.label}. Used from your next message.`;
			return setting ? detailMenu(setting, this.deps.config.assistant, saved) : overviewMenu(this.deps.config.assistant, saved);
		} catch (err) {
			if (err instanceof ChatSettingRefusedError) return overviewMenu(config, err.message);
			throw err;
		}
	}

	/** What the person wrote, under a line saying when they sent it and how long after their previous message. */
	private async stamped(message: InboundMessage, sessions: SessionStore): Promise<string> {
		const { timestamps, timeZone } = this.deps.config.assistant;
		if (!timestamps) return message.text;
		return stampMessage(message.text, { sentAt: this.sentAt(message), previousAt: await sessions.lastMessageAt(message.conversation), lastReplyAt: await sessions.lastReplyAt(message.conversation), receivedAt: this.deps.now(), timeZone: timeZone ?? localTimeZone() });
	}

	/** Continues the conversation's earlier run when there is one; if that run has gone, starts afresh once. */
	private async ask(text: string, channelTitle: string, conversation: string, resumeSessionId: string | null, sessions: SessionStore, signal: AbortSignal): Promise<AssistantAnswer> {
		try {
			return await this.deps.driver.ask({ text, channelTitle, resumeSessionId }, signal);
		} catch (err) {
			if (!(err instanceof AssistantError) || err.kind !== 'session-gone') throw err;
			await sessions.forget(conversation);
			return this.deps.driver.ask({ text, channelTitle, resumeSessionId: null }, signal);
		}
	}
}
