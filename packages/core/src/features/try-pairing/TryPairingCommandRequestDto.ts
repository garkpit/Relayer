import { Command, type HasAuditInfo } from '@garkpit/mediator';
import type { RelaySender } from '../../spec.ts';
import type { TryPairingCommandResponseDto } from './TryPairingCommandResponseDto.ts';

/**
 * An unpaired sender's message, tried as the pairing code. The message itself is never written to the audit trail.
 * It carries no lock: two senders may try at the same moment, and the pairing file takes them one after the other.
 */
export class TryPairingCommandRequestDto extends Command<TryPairingCommandResponseDto> implements HasAuditInfo {
	constructor(
		public readonly relay: string,
		public readonly sender: RelaySender,
		public readonly text: string
	) {
		super();
	}
	auditInfo() {
		return { action: 'pairing.attempt', resourceId: this.relay, details: { relay: this.relay, senderId: this.sender.id, senderName: this.sender.name ?? null } };
	}
}
