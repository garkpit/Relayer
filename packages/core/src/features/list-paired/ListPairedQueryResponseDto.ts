import type { PairedSender } from '../../pairing.ts';

export interface ListPairedQueryResponseDto {
	readonly relay: string;
	readonly paired: readonly PairedSender[];
	/** True while a pairing code is waiting to be used. */
	readonly codeWaiting: boolean;
}
