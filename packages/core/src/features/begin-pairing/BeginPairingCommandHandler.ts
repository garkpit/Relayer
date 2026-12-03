import type { Handler } from '@garkpit/mediator';
import { PAIRING_MINUTES, PairingStore } from '../../pairing.ts';
import type { HandlerDeps } from '../deps.ts';
import type { BeginPairingCommandRequestDto } from './BeginPairingCommandRequestDto.ts';
import type { BeginPairingCommandResponseDto } from './BeginPairingCommandResponseDto.ts';

export class BeginPairingCommandHandler implements Handler<BeginPairingCommandRequestDto, BeginPairingCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: BeginPairingCommandRequestDto): Promise<BeginPairingCommandResponseDto> {
		const loaded = await this.deps.host.load(req.relay);
		// Ask the Relay first: if it cannot say where to send the code (a bad token), no code is made.
		const instructions = await loaded.relay.pair(loaded.ctx);
		const { code, expiresAt } = await new PairingStore(loaded.ctx.stateDir, this.deps.now).begin();
		return { relay: loaded.manifest.name, title: loaded.manifest.title, code, expiresAt, minutes: PAIRING_MINUTES, instructions: instructions.text };
	}
}
