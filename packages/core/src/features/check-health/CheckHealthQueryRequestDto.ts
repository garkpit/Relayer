import { Query } from '@garkpit/mediator';
import type { CheckHealthQueryResponseDto } from './CheckHealthQueryResponseDto.ts';

/** Is everything in place for messages to get through? What `relayer doctor` shows. */
export class CheckHealthQueryRequestDto extends Query<CheckHealthQueryResponseDto> {
	/** @param live also ask each Relay to reach its service (one network call each) */
	constructor(public readonly live: boolean = true) {
		super();
	}
}
