import { Query } from '@garkpit/mediator';
import type { ListPairedQueryResponseDto } from './ListPairedQueryResponseDto.ts';

/** Who is paired on one Relay. */
export class ListPairedQueryRequestDto extends Query<ListPairedQueryResponseDto> {
	constructor(public readonly relay: string) {
		super();
	}
}
