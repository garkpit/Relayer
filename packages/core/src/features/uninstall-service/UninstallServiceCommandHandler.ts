import type { Handler } from '@garkpit/mediator';
import { rm } from 'node:fs/promises';
import { UnsupportedPlatformError } from '../../errors.ts';
import { SERVICE_LABEL, servicePlistPath } from '../../service.ts';
import type { HandlerDeps } from '../deps.ts';
import type { UninstallServiceCommandRequestDto } from './UninstallServiceCommandRequestDto.ts';
import type { UninstallServiceCommandResponseDto } from './UninstallServiceCommandResponseDto.ts';

export class UninstallServiceCommandHandler implements Handler<UninstallServiceCommandRequestDto, UninstallServiceCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(_req: UninstallServiceCommandRequestDto): Promise<UninstallServiceCommandResponseDto> {
		const { env, launchctl, uid, platform } = this.deps;
		if (platform !== 'darwin') throw new UnsupportedPlatformError(platform);
		const plistPath = servicePlistPath(env.HOME!);
		const existed = await this.deps.fileExists(plistPath);
		const out = await launchctl(['bootout', `gui/${uid}/${SERVICE_LABEL}`]);
		await rm(plistPath, { force: true });
		return { label: SERVICE_LABEL, plistPath, removed: existed || out.code === 0 };
	}
}
