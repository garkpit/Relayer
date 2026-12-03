import type { Handler } from '@garkpit/mediator';
import { findSetting } from '../../chat-settings.ts';
import { saveAssistantSetting } from '../../config.ts';
import { ChatSettingRefusedError } from '../../errors.ts';
import type { HandlerDeps } from '../deps.ts';
import type { ChangeChatSettingCommandRequestDto } from './ChangeChatSettingCommandRequestDto.ts';
import type { ChangeChatSettingCommandResponseDto } from './ChangeChatSettingCommandResponseDto.ts';

export class ChangeChatSettingCommandHandler implements Handler<ChangeChatSettingCommandRequestDto, ChangeChatSettingCommandResponseDto> {
	constructor(private readonly deps: HandlerDeps) {}

	async handle(req: ChangeChatSettingCommandRequestDto): Promise<ChangeChatSettingCommandResponseDto> {
		const setting = findSetting(req.name);
		if (!setting) throw new ChatSettingRefusedError(`There is no setting called "${req.name}". Send /settings to see them.`);
		const option = setting.options.find((o) => o.word === req.word.toLowerCase());
		if (!option) throw new ChatSettingRefusedError(`"${req.word}" is not a choice for ${setting.title}. The choices are: ${setting.options.map((o) => o.word).join(', ')}.`);
		// Written to the settings file first, so it survives a restart; then put into the settings in use.
		const next = await saveAssistantSetting(this.deps.paths, setting.key, option.value);
		const live = this.deps.config.assistant as Record<string, unknown>;
		for (const key of Object.keys(live)) if (!(key in next)) delete live[key];
		Object.assign(live, next);
		// A run that is already open was started with the old settings. Close it; the next message starts a
		// new one that carries on the same conversation.
		this.deps.driver.close?.();
		return { title: setting.title, label: option.label };
	}
}
