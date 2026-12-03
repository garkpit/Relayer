import type { Handler } from '@garkpit/mediator';
import { relayStateDir } from '../../env.ts';
import { PairingStore } from '../../pairing.ts';
import { resolveSecrets } from '../../secrets.ts';
import type { HandlerDeps } from '../deps.ts';
import type { ListRelaysQueryRequestDto } from './ListRelaysQueryRequestDto.ts';
import type { ListRelaysQueryResponseDto, RelaySummary } from './ListRelaysQueryResponseDto.ts';

export class ListRelaysQueryHandler implements Handler<ListRelaysQueryRequestDto, ListRelaysQueryResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(_req: ListRelaysQueryRequestDto): Promise<ListRelaysQueryResponseDto> {
		const { paths, env, host } = this.deps;
		const relays: RelaySummary[] = [];
		for (const found of await host.discover()) {
			if (!found.ok) {
				relays.push({ ok: false, dir: found.dir, problems: found.problems });
				continue;
			}
			const m = found.manifest;
			const secrets = await resolveSecrets(m.secrets, env, paths.secretFiles);
			const paired = await new PairingStore(relayStateDir(paths, m.name)).paired();
			relays.push({
				ok: true,
				name: m.name,
				title: m.title,
				version: m.version,
				transport: m.transport,
				description: m.description,
				dir: found.dir,
				secrets: m.secrets.map((s) => ({ name: s.name, required: s.required, present: s.name in secrets.values, source: secrets.sources[s.name] ?? null })),
				network: m.permissions.network,
				listen: m.permissions.listen ?? null,
				paired: paired.length
			});
		}
		return { relays, searched: paths.relayDirs };
	}
}
