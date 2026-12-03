import { Command, type HasAuditInfo, type HasMutexKey } from '@garkpit/mediator';
import type { ChangeChatSettingCommandResponseDto } from './ChangeChatSettingCommandResponseDto.ts';

/** Changes one of the settings a paired person may change from the chat (`/set model sonnet`). The audit trail records who changed what. */
export class ChangeChatSettingCommandRequestDto extends Command<ChangeChatSettingCommandResponseDto> implements HasAuditInfo, HasMutexKey {
	constructor(
		public readonly relay: string,
		public readonly senderId: string,
		/** The setting's command word, e.g. `model`. */
		public readonly name: string,
		/** The choice's word, e.g. `sonnet`. */
		public readonly word: string
	) {
		super();
	}
	mutexKey(): string {
		return 'settings';
	}
	auditInfo() {
		return { action: 'settings.change', resourceId: this.name, details: { relay: this.relay, senderId: this.senderId, setting: this.name, value: this.word } };
	}
}
