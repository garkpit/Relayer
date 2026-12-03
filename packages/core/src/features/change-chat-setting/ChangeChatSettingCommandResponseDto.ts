export interface ChangeChatSettingCommandResponseDto {
	/** The setting's title, e.g. "Model". */
	readonly title: string;
	/** The new value in words, e.g. "sonnet". */
	readonly label: string;
}
