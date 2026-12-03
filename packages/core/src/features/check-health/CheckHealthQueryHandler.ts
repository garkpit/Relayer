import type { Handler } from '@garkpit/mediator';
import { relayStateDir } from '../../env.ts';
import { SecretsMissingError } from '../../errors.ts';
import { PairingStore } from '../../pairing.ts';
import { serviceState } from '../../service.ts';
import type { HandlerDeps } from '../deps.ts';
import type { CheckHealthQueryRequestDto } from './CheckHealthQueryRequestDto.ts';
import type { CheckHealthQueryResponseDto, HealthCheck } from './CheckHealthQueryResponseDto.ts';

const LIVE_CHECK_MS = 15_000;

function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${what} did not answer within ${ms / 1000} seconds`)), ms);
		work.then(
			(v) => (clearTimeout(timer), resolve(v)),
			(e) => (clearTimeout(timer), reject(e))
		);
	});
}

export class CheckHealthQueryHandler implements Handler<CheckHealthQueryRequestDto, CheckHealthQueryResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: CheckHealthQueryRequestDto): Promise<CheckHealthQueryResponseDto> {
		const { paths, host, driver } = this.deps;
		const checks: HealthCheck[] = [];
		const found = await host.discover();
		const good = found.flatMap((r) => (r.ok ? [r] : []));

		for (const bad of found) {
			if (bad.ok) continue;
			checks.push({ id: `manifest:${bad.dir}`, status: 'fail', label: `Relay in ${bad.dir}`, detail: bad.problems.map((p) => `${p.field} ${p.message}`).join('; '), fix: `Correct relay.json in ${bad.dir}.` });
		}
		if (good.length === 0) {
			checks.push({ id: 'relays', status: 'fail', label: 'Relays', detail: `None found. Looked in: ${paths.relayDirs.join(', ')}`, fix: 'Install a Relay (a folder with a relay.json) into one of those folders, or point RELAYER_RELAY_DIRS at the folder that holds it.' });
		}

		for (const r of good) {
			const name = r.manifest.name;
			const title = r.manifest.title;
			let loaded;
			try {
				loaded = await host.load(name);
			} catch (err) {
				const secrets = err instanceof SecretsMissingError;
				checks.push({
					id: `${secrets ? 'secrets' : 'load'}:${name}`,
					status: 'fail',
					label: `${title}: ${secrets ? 'secrets' : 'loads'}`,
					detail: secrets ? `Not set: ${err.missing.map((s) => s.name).join(', ')}` : (err as Error).message,
					fix: secrets ? `Add ${err.missing.map((s) => `${s.name}=…`).join(' and ')} to ${err.secretsFile} (${err.missing.map((s) => s.description).join(' ')})` : `See Setup.md in ${r.dir}.`
				});
				continue;
			}
			checks.push({ id: `load:${name}`, status: 'ok', label: `${title}: loads`, detail: `version ${r.manifest.version}, from ${r.dir}`, fix: null });

			if (req.live && loaded.relay.check) {
				try {
					const live = await within(loaded.relay.check(loaded.ctx), LIVE_CHECK_MS, `The ${title} service`);
					checks.push({ id: `live:${name}`, status: live.ok ? 'ok' : 'fail', label: `${title}: reaches its service`, detail: live.detail, fix: live.ok ? null : `See Setup.md in ${r.dir}.` });
				} catch (err) {
					checks.push({ id: `live:${name}`, status: 'fail', label: `${title}: reaches its service`, detail: (err as Error).message, fix: 'Check this computer is online, then run "relayer doctor" again.' });
				}
			}

			const paired = await new PairingStore(relayStateDir(paths, name)).paired();
			checks.push(
				paired.length
					? { id: `paired:${name}`, status: 'ok', label: `${title}: paired`, detail: `${paired.length} sender${paired.length === 1 ? '' : 's'} paired`, fix: null }
					: { id: `paired:${name}`, status: 'fail', label: `${title}: paired`, detail: 'Nobody is paired, so every message would be refused.', fix: `Run "relayer pair ${name}" and send the code it shows from your own account.` }
			);
		}

		const assistant = await driver.available();
		checks.push({ id: 'assistant', status: assistant.ok ? 'ok' : 'fail', label: 'Assistant', detail: assistant.detail, fix: assistant.ok ? null : 'Install Claude Code and sign in, or set assistant.command in config.json.' });

		if (this.deps.platform === 'darwin') {
			const state = await serviceState(this.deps.launchctl, this.deps.uid, this.deps.env.HOME!, this.deps.fileExists);
			checks.push(
				state.running
					? { id: 'service', status: 'ok', label: 'Background job', detail: `running${state.pid ? ` (process ${state.pid})` : ''}`, fix: null }
					: { id: 'service', status: 'note', label: 'Background job', detail: state.installed ? 'installed but not running' : 'not installed, so messages are only answered while "relayer start" is running in a terminal', fix: 'Run "relayer install-launchd" to keep Relayer running in the background and after a restart.' }
			);
		}

		return { ok: checks.every((c) => c.status !== 'fail'), checks };
	}
}
