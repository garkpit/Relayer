/** What every handler is given. Built once in `createRelayer`; tests pass stand-ins. */
import type { MediatorPort } from '@garkpit/mediator';
import type { AssistantDriver } from '../assistant.ts';
import type { RelayerConfig } from '../config.ts';
import type { Env, RelayerPaths } from '../env.ts';
import type { RelayHost } from '../host.ts';
import type { Launchctl } from '../service.ts';

export interface HandlerDeps {
	readonly paths: RelayerPaths;
	readonly env: Env;
	readonly config: RelayerConfig;
	readonly host: RelayHost;
	readonly driver: AssistantDriver;
	/** For a handler that sends another request (a message that turns out to be a pairing code). */
	readonly mediator: () => MediatorPort;
	readonly now: () => Date;
	readonly launchctl: Launchctl;
	readonly platform: string;
	readonly uid: number;
	readonly fileExists: (path: string) => Promise<boolean>;
	/** Waits this many milliseconds. Tests pass one that returns at once. */
	readonly pause: (ms: number) => Promise<void>;
}
