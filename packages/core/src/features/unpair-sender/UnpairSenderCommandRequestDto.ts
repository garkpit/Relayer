import { Command, type HasAuditInfo, type HasMutexKey } from '@garkpit/mediator';
import type { UnpairSenderCommandResponseDto } from './UnpairSenderCommandResponseDto.ts';

/** Takes a sender's pairing away. Their next message is refused. */
export class UnpairSenderCommandRequestDto extends Command<UnpairSenderCommandResponseDto> implements HasAuditInfo, HasMutexKey {
	constructor(
		public readonly relay: string,
		public readonly senderId: string
	) {
		super();
	}
	mutexKey(): string {
		return `pairing:${this.relay}`;
	}
	auditInfo() {
		return { action: 'pairing.remove', resourceId: this.relay, details: { relay: this.relay, senderId: this.senderId } };
	}
}
