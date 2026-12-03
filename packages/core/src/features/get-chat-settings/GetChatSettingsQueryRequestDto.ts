import { Query } from '@garkpit/mediator';
import type { GetChatSettingsQueryResponseDto } from './GetChatSettingsQueryResponseDto.ts';

/** The settings a person can change from the chat, each with its current value. */
export class GetChatSettingsQueryRequestDto extends Query<GetChatSettingsQueryResponseDto> {}
