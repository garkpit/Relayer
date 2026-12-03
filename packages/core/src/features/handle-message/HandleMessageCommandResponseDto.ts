export interface HandleMessageCommandResponseDto {
	/** `answered`: the assistant's reply was sent. `paired`: the message was a correct pairing code. `settings`: it was a settings command, answered by Relayer itself. */
	readonly outcome: 'answered' | 'paired' | 'settings';
	readonly relay: string;
	readonly senderId: string;
	/** How long the assistant took, for `answered`. */
	readonly assistantMs: number | null;
}
