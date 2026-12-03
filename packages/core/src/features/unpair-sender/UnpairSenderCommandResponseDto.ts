export interface UnpairSenderCommandResponseDto {
	readonly relay: string;
	readonly senderId: string;
	/** How many senders are still paired on this Relay. */
	readonly remaining: number;
}
