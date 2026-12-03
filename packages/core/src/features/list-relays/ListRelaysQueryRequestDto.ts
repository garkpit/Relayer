import { Query } from '@garkpit/mediator';
import type { ListRelaysQueryResponseDto } from './ListRelaysQueryResponseDto.ts';

/** Every Relay found on this computer, working or not. */
export class ListRelaysQueryRequestDto extends Query<ListRelaysQueryResponseDto> {}
