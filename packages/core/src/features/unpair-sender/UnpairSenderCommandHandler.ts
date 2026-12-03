import type { Handler } from '@garkpit/mediator';
import { relayStateDir } from '../../env.ts';
import { NotPairedError, RelayNotFoundError } from '../../errors.ts';
import { PairingStore } from '../../pairing.ts';
import type { HandlerDeps } from '../deps.ts';
import type { UnpairSenderCommandRequestDto } from './UnpairSenderCommandRequestDto.ts';
import type { UnpairSenderCommandResponseDto } from './UnpairSenderCommandResponseDto.ts';

export class UnpairSenderCommandHandler implements Handler<UnpairSenderCommandRequestDto, UnpairSenderCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: UnpairSenderCommandRequestDto): Promise<UnpairSenderCommandResponseDto> {
		const names = (await this.deps.host.discover()).flatMap((r) => (r.ok ? [r.manifest.name] : []));
		if (!names.includes(req.relay)) throw new RelayNotFoundError(req.relay, names);
		const store = new PairingStore(relayStateDir(this.deps.paths, req.relay), this.deps.now);
		if (!(await store.unpair(req.senderId))) throw new NotPairedError(req.relay, req.senderId);
		return { relay: req.relay, senderId: req.senderId, remaining: (await store.paired()).length };
	}
}
