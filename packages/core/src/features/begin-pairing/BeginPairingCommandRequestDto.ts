import { Command, type HasAuditInfo, type HasMutexKey } from '@garkpit/mediator';
import type { BeginPairingCommandResponseDto } from './BeginPairingCommandResponseDto.ts';

/** Makes a pairing code for one Relay. An earlier unused code for that Relay stops working. */
export class BeginPairingCommandRequestDto extends Command<BeginPairingCommandResponseDto> implements HasAuditInfo, HasMutexKey {
	constructor(public readonly relay: string) {
		super();
	}
	mutexKey(): string {
		return `pairing:${this.relay}`;
	}
	auditInfo() {
		return { action: 'pairing.begin', resourceId: this.relay, details: { relay: this.relay } };
	}
}
