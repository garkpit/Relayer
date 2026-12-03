import type { Handler } from '@garkpit/mediator';
import { relayStateDir } from '../../env.ts';
import { RelayNotFoundError } from '../../errors.ts';
import { PairingStore } from '../../pairing.ts';
import type { HandlerDeps } from '../deps.ts';
import type { ListPairedQueryRequestDto } from './ListPairedQueryRequestDto.ts';
import type { ListPairedQueryResponseDto } from './ListPairedQueryResponseDto.ts';

export class ListPairedQueryHandler implements Handler<ListPairedQueryRequestDto, ListPairedQueryResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: ListPairedQueryRequestDto): Promise<ListPairedQueryResponseDto> {
		const names = (await this.deps.host.discover()).flatMap((r) => (r.ok ? [r.manifest.name] : []));
		if (!names.includes(req.relay)) throw new RelayNotFoundError(req.relay, names);
		const store = new PairingStore(relayStateDir(this.deps.paths, req.relay), this.deps.now);
		return { relay: req.relay, paired: await store.paired(), codeWaiting: await store.codeWaiting() };
	}
}
