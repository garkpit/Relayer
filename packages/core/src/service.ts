/**
 * Keeping Relayer running in the background on macOS: the launchd job that runs `relayer start`, starts it
 * again if it stops, and brings it back after a restart of the computer.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Env, RelayerPaths } from './env.ts';

export const SERVICE_LABEL = 'com.garkpit.relayer';

export interface ServiceSpec {
	/** The full command that runs `relayer start`, e.g. the path to bun, the path to the command's entry file, `start`. */
	readonly programArguments: readonly string[];
	readonly logPath: string;
	/** Environment the job runs with. launchd starts jobs with almost none, so PATH and HOME must be given. */
	readonly environment: Readonly<Record<string, string>>;
}

export const servicePlistPath = (userHome: string): string => join(userHome, 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`);
export const serviceLogPath = (paths: RelayerPaths): string => join(paths.home, 'logs', 'relayer.log');

/** The environment the background job needs, taken from the one the command was run in. */
export function serviceEnvironment(env: Env): Record<string, string> {
	const keep = ['HOME', 'PATH', 'RELAYER_HOME', 'RELAYER_RELAY_DIRS', 'CLAUDE_CONFIG_DIR', 'LANG'];
	return Object.fromEntries(keep.flatMap((k) => (env[k] ? [[k, env[k]!]] : [])));
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function servicePlist(spec: ServiceSpec): string {
	const args = spec.programArguments.map((a) => `\t\t<string>${xml(a)}</string>`).join('\n');
	const env = Object.entries(spec.environment)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([k, v]) => `\t\t<key>${xml(k)}</key>\n\t\t<string>${xml(v)}</string>`)
		.join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${SERVICE_LABEL}</string>
	<key>ProgramArguments</key>
	<array>
${args}
	</array>
	<key>EnvironmentVariables</key>
	<dict>
${env}
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<true/>
	<key>ThrottleInterval</key>
	<integer>10</integer>
	<key>ProcessType</key>
	<string>Background</string>
	<key>StandardOutPath</key>
	<string>${xml(spec.logPath)}</string>
	<key>StandardErrorPath</key>
	<string>${xml(spec.logPath)}</string>
</dict>
</plist>
`;
}

export interface CommandResult {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs `launchctl`. Swapped for a stand-in in tests, so no test touches the real launchd. */
export type Launchctl = (args: readonly string[]) => Promise<CommandResult>;

export const realLaunchctl: Launchctl = (args) =>
	new Promise((resolve) => {
		const child = spawn('launchctl', [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
		child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
		child.on('error', (err) => resolve({ code: 127, stdout, stderr: String(err) }));
		child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
	});

export interface ServiceState {
	readonly installed: boolean;
	readonly running: boolean;
	readonly pid: number | null;
	readonly plistPath: string;
}

export async function serviceState(launchctl: Launchctl, uid: number, userHome: string, exists: (path: string) => Promise<boolean>): Promise<ServiceState> {
	const plistPath = servicePlistPath(userHome);
	const installed = await exists(plistPath);
	const printed = await launchctl(['print', `gui/${uid}/${SERVICE_LABEL}`]);
	const pidMatch = /^\s*pid = (\d+)/m.exec(printed.stdout);
	const running = printed.code === 0 && /^\s*state = running/m.test(printed.stdout);
	return { installed, running, pid: pidMatch ? Number(pidMatch[1]) : null, plistPath };
}
