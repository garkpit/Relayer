export interface ChatSettingState {
	/** The word used in commands: `/set model sonnet`. */
	readonly name: string;
	readonly title: string;
	readonly about: string;
	/** The current value in words. */
	readonly current: string;
	readonly choices: readonly string[];
}

export interface GetChatSettingsQueryResponseDto {
	readonly settings: readonly ChatSettingState[];
}
