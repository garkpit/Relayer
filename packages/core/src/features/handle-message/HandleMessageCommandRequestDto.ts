import { Command, type HasAuditInfo, type HasMutexKey } from '@garkpit/mediator';
import type { InboundMessage } from '../../spec.ts';
import type { HandleMessageCommandResponseDto } from './HandleMessageCommandResponseDto.ts';

/**
 * One message that arrived on a Relay: check the sender, run the assistant, send the answer back.
 * The audit trail records who and when, never what was said.
 */
export class HandleMessageCommandRequestDto extends Command<HandleMessageCommandResponseDto> implements HasAuditInfo, HasMutexKey {
	constructor(
		public readonly relay: string,
		public readonly message: InboundMessage
	) {
		super();
	}
	/** One message at a time per conversation, so answers come back in the order the messages were sent. */
	mutexKey(): string {
		return `conversation:${this.relay}:${this.message.conversation}`;
	}
	auditInfo() {
		const m = this.message;
		return { action: 'message.handle', resourceId: `${this.relay}:${m.conversation}`, details: { relay: this.relay, senderId: m.sender.id, senderName: m.sender.name ?? null, messageId: m.id, characters: m.text.length } };
	}
}
