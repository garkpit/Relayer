export interface UninstallServiceCommandResponseDto {
	readonly label: string;
	readonly plistPath: string;
	/** False when there was nothing to remove. */
	readonly removed: boolean;
}
