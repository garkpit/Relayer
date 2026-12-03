import { Command, type HasAuditInfo, type HasMutexKey } from '@garkpit/mediator';
import type { InstallServiceCommandResponseDto } from './InstallServiceCommandResponseDto.ts';

/** Sets Relayer up to run in the background on macOS and starts it. Running it again replaces the earlier setup. */
export class InstallServiceCommandRequestDto extends Command<InstallServiceCommandResponseDto> implements HasAuditInfo, HasMutexKey {
	/** @param programArguments the full command that runs `relayer start` */
	constructor(public readonly programArguments: readonly string[]) {
		super();
	}
	mutexKey(): string {
		return 'service';
	}
	auditInfo() {
		return { action: 'service.install', details: { programArguments: [...this.programArguments] } };
	}
}
