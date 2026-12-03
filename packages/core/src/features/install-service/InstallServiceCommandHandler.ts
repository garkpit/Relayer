import type { Handler } from '@garkpit/mediator';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ServiceError, UnsupportedPlatformError } from '../../errors.ts';
import { SERVICE_LABEL, serviceEnvironment, serviceLogPath, servicePlist, servicePlistPath, serviceState } from '../../service.ts';
import type { HandlerDeps } from '../deps.ts';
import type { InstallServiceCommandRequestDto } from './InstallServiceCommandRequestDto.ts';
import type { InstallServiceCommandResponseDto } from './InstallServiceCommandResponseDto.ts';

export class InstallServiceCommandHandler implements Handler<InstallServiceCommandRequestDto, InstallServiceCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: InstallServiceCommandRequestDto): Promise<InstallServiceCommandResponseDto> {
		const { env, paths, launchctl, uid, platform } = this.deps;
		if (platform !== 'darwin') throw new UnsupportedPlatformError(platform);
		const userHome = env.HOME!;
		const plistPath = servicePlistPath(userHome);
		const logPath = serviceLogPath(paths);
		await mkdir(dirname(logPath), { recursive: true, mode: 0o700 });
		await mkdir(dirname(plistPath), { recursive: true });
		await writeFile(plistPath, servicePlist({ programArguments: req.programArguments, logPath, environment: serviceEnvironment(env) }), { mode: 0o644 });
		await chmod(plistPath, 0o644);
		const domain = `gui/${uid}`;
		// Replace a job already loaded under this name; "not loaded" is the normal answer on a first install.
		await launchctl(['bootout', `${domain}/${SERVICE_LABEL}`]);
		const started = await launchctl(['bootstrap', domain, plistPath]);
		if (started.code !== 0) throw new ServiceError(`launchd would not start the background job (launchctl bootstrap exited ${started.code}: ${started.stderr.trim() || started.stdout.trim()}). The job file is at ${plistPath}.`);
		// launchd takes a moment to start the job, so asking at once would wrongly say "not running".
		let state = await serviceState(launchctl, uid, userHome, this.deps.fileExists);
		for (let tries = 0; !state.running && tries < 10; tries++) {
			await this.deps.pause(500);
			state = await serviceState(launchctl, uid, userHome, this.deps.fileExists);
		}
		return { label: SERVICE_LABEL, plistPath, logPath, running: state.running, pid: state.pid };
	}
}
