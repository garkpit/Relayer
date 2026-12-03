import type { Handler } from '@garkpit/mediator';
import { relayStateDir } from '../../env.ts';
import { PairingRefusedError } from '../../errors.ts';
import { PairingStore } from '../../pairing.ts';
import type { HandlerDeps } from '../deps.ts';
import type { TryPairingCommandRequestDto } from './TryPairingCommandRequestDto.ts';
import type { TryPairingCommandResponseDto } from './TryPairingCommandResponseDto.ts';

/** Pairs the sender when the code is right; throws `PairingRefusedError` otherwise, so the audit trail records why. */
export class TryPairingCommandHandler implements Handler<TryPairingCommandRequestDto, TryPairingCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: TryPairingCommandRequestDto): Promise<TryPairingCommandResponseDto> {
		const store = new PairingStore(relayStateDir(this.deps.paths, req.relay), this.deps.now);
		const result = await store.attempt(req.sender, req.text);
		if (result !== 'paired') throw new PairingRefusedError(result);
		return { relay: req.relay, senderId: req.sender.id };
	}
}
