import type { ManifestProblem } from '../../manifest.ts';
import type { Transport } from '../../spec.ts';

export interface RelaySecretState {
	readonly name: string;
	readonly required: boolean;
	readonly present: boolean;
	/** `environment`, or the file it was read from. Never the value. */
	readonly source: string | null;
}

export type RelaySummary =
	| {
			readonly ok: true;
			readonly name: string;
			readonly title: string;
			readonly version: string;
			readonly transport: Transport;
			readonly description: string;
			readonly dir: string;
			readonly secrets: readonly RelaySecretState[];
			readonly network: readonly string[];
			readonly listen: number | null;
			readonly paired: number;
	  }
	| { readonly ok: false; readonly dir: string; readonly problems: readonly ManifestProblem[] };

export interface ListRelaysQueryResponseDto {
	readonly relays: readonly RelaySummary[];
	/** The folders that were looked in, in order. */
	readonly searched: readonly string[];
}
