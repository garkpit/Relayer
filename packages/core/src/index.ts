/** `createRelayer` builds the mediator every door (the command line, the background job) sends its requests through. */
import { AuditBehavior, createMediator, LoggingBehavior, MutexBehavior, type AuditEntry, type Mediator, type MediatorLogSink } from '@garkpit/mediator';
import { appendFile, mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ClaudeCodeDriver, type AssistantDriver } from './assistant.ts';
import { loadConfig, type RelayerConfig } from './config.ts';
import { resolvePaths, type Env, type RelayerPaths } from './env.ts';
import { errorCode } from './errors.ts';
import { BeginPairingCommandHandler } from './features/begin-pairing/BeginPairingCommandHandler.ts';
import { BeginPairingCommandRequestDto } from './features/begin-pairing/BeginPairingCommandRequestDto.ts';
import { ChangeChatSettingCommandHandler } from './features/change-chat-setting/ChangeChatSettingCommandHandler.ts';
import { ChangeChatSettingCommandRequestDto } from './features/change-chat-setting/ChangeChatSettingCommandRequestDto.ts';
import { GetChatSettingsQueryHandler } from './features/get-chat-settings/GetChatSettingsQueryHandler.ts';
import { GetChatSettingsQueryRequestDto } from './features/get-chat-settings/GetChatSettingsQueryRequestDto.ts';
import { CheckHealthQueryHandler } from './features/check-health/CheckHealthQueryHandler.ts';
import { CheckHealthQueryRequestDto } from './features/check-health/CheckHealthQueryRequestDto.ts';
import type { HandlerDeps } from './features/deps.ts';
import { HandleMessageCommandHandler } from './features/handle-message/HandleMessageCommandHandler.ts';
import { HandleMessageCommandRequestDto } from './features/handle-message/HandleMessageCommandRequestDto.ts';
import { InstallServiceCommandHandler } from './features/install-service/InstallServiceCommandHandler.ts';
import { InstallServiceCommandRequestDto } from './features/install-service/InstallServiceCommandRequestDto.ts';
import { ListPairedQueryHandler } from './features/list-paired/ListPairedQueryHandler.ts';
import { ListPairedQueryRequestDto } from './features/list-paired/ListPairedQueryRequestDto.ts';
import { ListRelaysQueryHandler } from './features/list-relays/ListRelaysQueryHandler.ts';
import { ListRelaysQueryRequestDto } from './features/list-relays/ListRelaysQueryRequestDto.ts';
import { TryPairingCommandHandler } from './features/try-pairing/TryPairingCommandHandler.ts';
import { TryPairingCommandRequestDto } from './features/try-pairing/TryPairingCommandRequestDto.ts';
import { UninstallServiceCommandHandler } from './features/uninstall-service/UninstallServiceCommandHandler.ts';
import { UninstallServiceCommandRequestDto } from './features/uninstall-service/UninstallServiceCommandRequestDto.ts';
import { UnpairSenderCommandHandler } from './features/unpair-sender/UnpairSenderCommandHandler.ts';
import { UnpairSenderCommandRequestDto } from './features/unpair-sender/UnpairSenderCommandRequestDto.ts';
import { RelayHost, type LogSink } from './host.ts';
import type { RelayImporter } from './loader.ts';
import { realLaunchctl, type Launchctl } from './service.ts';

export interface RelayerOptions {
	readonly env: Env;
	/** Where Relayer's own log lines go. Default: nowhere. */
	readonly log?: LogSink;
	/** Stand-ins, for tests. */
	readonly driver?: AssistantDriver;
	readonly importer?: RelayImporter;
	readonly launchctl?: Launchctl;
	readonly now?: () => Date;
	readonly platform?: string;
	readonly uid?: number;
	/** How to wait. Tests pass one that returns at once. */
	readonly pause?: (ms: number) => Promise<void>;
	/** Where the mediator's own "request started / finished" lines go. Default: nowhere. */
	readonly requestLog?: MediatorLogSink;
}

export interface Relayer {
	readonly mediator: Mediator;
	readonly host: RelayHost;
	readonly paths: RelayerPaths;
	readonly config: RelayerConfig;
}

export const auditPath = (paths: RelayerPaths): string => join(paths.home, 'logs', 'audit.jsonl');

const silentRequests: MediatorLogSink = () => undefined;

export async function createRelayer(opts: RelayerOptions): Promise<Relayer> {
	const paths = resolvePaths(opts.env);
	const config = await loadConfig(paths);
	const log: LogSink = opts.log ?? (() => undefined);
	const host = new RelayHost({ paths, env: opts.env, log, ...(opts.importer ? { importer: opts.importer } : {}) });
	const driver = opts.driver ?? new ClaudeCodeDriver(config.assistant, paths.assistantDir, opts.env);
	host.signal.addEventListener('abort', () => driver.close?.(), { once: true });

	const appendEntry = async (entry: AuditEntry): Promise<void> => {
		const path = auditPath(paths);
		await mkdir(dirname(path), { recursive: true, mode: 0o700 });
		await appendFile(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
	};
	const audit = new AuditBehavior({
		appendEntry,
		mapError: (error) => ({ code: errorCode(error) }),
		defaultActor: 'local',
		reportFailure: (message, context) => log('error', 'relayer', `could not write the audit trail: ${message}`, context)
	});
	const mediator = createMediator({ behaviors: [new LoggingBehavior(opts.requestLog ?? silentRequests), new MutexBehavior(), audit] });

	const deps: HandlerDeps = {
		paths,
		env: opts.env,
		config,
		host,
		driver,
		mediator: () => mediator,
		now: opts.now ?? (() => new Date()),
		launchctl: opts.launchctl ?? realLaunchctl,
		platform: opts.platform ?? process.platform,
		uid: opts.uid ?? process.getuid?.() ?? 0,
		fileExists: (path) => stat(path).then(() => true, () => false),
		pause: opts.pause ?? ((ms) => new Promise((done) => setTimeout(done, ms)))
	};
	mediator.register(ListRelaysQueryRequestDto, new ListRelaysQueryHandler(deps));
	mediator.register(CheckHealthQueryRequestDto, new CheckHealthQueryHandler(deps));
	mediator.register(BeginPairingCommandRequestDto, new BeginPairingCommandHandler(deps));
	mediator.register(TryPairingCommandRequestDto, new TryPairingCommandHandler(deps));
	mediator.register(ListPairedQueryRequestDto, new ListPairedQueryHandler(deps));
	mediator.register(UnpairSenderCommandRequestDto, new UnpairSenderCommandHandler(deps));
	mediator.register(HandleMessageCommandRequestDto, new HandleMessageCommandHandler(deps));
	mediator.register(GetChatSettingsQueryRequestDto, new GetChatSettingsQueryHandler(deps));
	mediator.register(ChangeChatSettingCommandRequestDto, new ChangeChatSettingCommandHandler(deps));
	mediator.register(InstallServiceCommandRequestDto, new InstallServiceCommandHandler(deps));
	mediator.register(UninstallServiceCommandRequestDto, new UninstallServiceCommandHandler(deps));
	return { mediator, host, paths, config };
}

export * from './spec.ts';
export * from './errors.ts';
export { checkManifest, checkManifestText, manifestJsonSchema, type ManifestProblem, type ManifestResult } from './manifest.ts';
export { AssistantError, ClaudeCodeDriver, type AssistantAnswer, type AssistantDriver, type AssistantTurn } from './assistant.ts';
export { ConfigError, configPath, DEFAULT_TOOLS, type RelayerConfig } from './config.ts';
export { resolvePaths, type Env, type RelayerPaths } from './env.ts';
export { RelayLoadError } from './loader.ts';
export { runRelays, type RunReport } from './runner.ts';
export { SERVICE_LABEL, serviceLogPath } from './service.ts';
export { AlreadyRunningError, claimRunner, runnerPid } from './lock.ts';
export type { LogLevel, LogSink } from './host.ts';
export type { PairedSender } from './pairing.ts';
export { ListRelaysQueryRequestDto, BeginPairingCommandRequestDto, CheckHealthQueryRequestDto, ListPairedQueryRequestDto, UnpairSenderCommandRequestDto, HandleMessageCommandRequestDto, InstallServiceCommandRequestDto, UninstallServiceCommandRequestDto, GetChatSettingsQueryRequestDto, ChangeChatSettingCommandRequestDto };
export type { GetChatSettingsQueryResponseDto, ChatSettingState } from './features/get-chat-settings/GetChatSettingsQueryResponseDto.ts';
export type { ChangeChatSettingCommandResponseDto } from './features/change-chat-setting/ChangeChatSettingCommandResponseDto.ts';
export { CHAT_SETTINGS, parseChatCommand, type ChatSetting, type Menu } from './chat-settings.ts';
export type { ListRelaysQueryResponseDto, RelaySummary } from './features/list-relays/ListRelaysQueryResponseDto.ts';
export type { CheckHealthQueryResponseDto, HealthCheck } from './features/check-health/CheckHealthQueryResponseDto.ts';
export type { BeginPairingCommandResponseDto } from './features/begin-pairing/BeginPairingCommandResponseDto.ts';
export type { ListPairedQueryResponseDto } from './features/list-paired/ListPairedQueryResponseDto.ts';
export type { UnpairSenderCommandResponseDto } from './features/unpair-sender/UnpairSenderCommandResponseDto.ts';
export type { HandleMessageCommandResponseDto } from './features/handle-message/HandleMessageCommandResponseDto.ts';
export type { InstallServiceCommandResponseDto } from './features/install-service/InstallServiceCommandResponseDto.ts';
export type { UninstallServiceCommandResponseDto } from './features/uninstall-service/UninstallServiceCommandResponseDto.ts';
export { describeGap, describeMoment, describeMomentShort, localTimeZone, replyStampLine, splitReplyStamp, splitStamp, stampLine, stampMessage, stampReply, type StampFacts } from './timestamp.ts';
