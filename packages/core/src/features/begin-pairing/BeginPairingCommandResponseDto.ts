export interface BeginPairingCommandResponseDto {
	readonly relay: string;
	readonly title: string;
	/** Shown once, on this computer only. Only its hash is stored. */
	readonly code: string;
	readonly expiresAt: string;
	readonly minutes: number;
	/** Where to send the code, in the Relay's own words. */
	readonly instructions: string;
}
