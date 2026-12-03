import type { Handler } from '@garkpit/mediator';
import { CHAT_SETTINGS, currentLabel } from '../../chat-settings.ts';
import type { HandlerDeps } from '../deps.ts';
import type { GetChatSettingsQueryRequestDto } from './GetChatSettingsQueryRequestDto.ts';
import type { GetChatSettingsQueryResponseDto } from './GetChatSettingsQueryResponseDto.ts';

export class GetChatSettingsQueryHandler implements Handler<GetChatSettingsQueryRequestDto, GetChatSettingsQueryResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(_req: GetChatSettingsQueryRequestDto): Promise<GetChatSettingsQueryResponseDto> {
		const config = this.deps.config.assistant;
		return { settings: CHAT_SETTINGS.map((s) => ({ name: s.name, title: s.title, about: s.about, current: currentLabel(s, config), choices: s.options.map((o) => o.word) })) };
	}
}
