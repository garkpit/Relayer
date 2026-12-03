import { Command, type HasAuditInfo, type HasMutexKey } from '@garkpit/mediator';
import type { UninstallServiceCommandResponseDto } from './UninstallServiceCommandResponseDto.ts';

/** Stops the background job and removes it. Pairings, settings and logs are kept. */
export class UninstallServiceCommandRequestDto extends Command<UninstallServiceCommandResponseDto> implements HasAuditInfo, HasMutexKey {
	mutexKey(): string {
		return 'service';
	}
	auditInfo() {
		return { action: 'service.uninstall', details: {} };
	}
}
