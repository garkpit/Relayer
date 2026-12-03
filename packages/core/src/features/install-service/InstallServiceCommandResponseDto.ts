export interface InstallServiceCommandResponseDto {
	readonly label: string;
	readonly plistPath: string;
	readonly logPath: string;
	readonly running: boolean;
	readonly pid: number | null;
}
