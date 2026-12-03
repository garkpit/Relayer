export interface HealthCheck {
	/** e.g. `secrets:telegram`. */
	readonly id: string;
	/** `fail` stops messages getting through. `note` is worth knowing but does not. */
	readonly status: 'ok' | 'fail' | 'note';
	readonly label: string;
	readonly detail: string;
	/** What to do about a `fail` or `note`. */
	readonly fix: string | null;
}

export interface CheckHealthQueryResponseDto {
	/** True when nothing failed. */
	readonly ok: boolean;
	readonly checks: readonly HealthCheck[];
}
