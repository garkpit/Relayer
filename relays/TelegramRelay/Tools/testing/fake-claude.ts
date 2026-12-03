#!/usr/bin/env bun
/**
 * A stand-in for the `claude` command, for tests. It answers the way `claude --print --output-format json`
 * does, and writes down the arguments and environment it was given so a test can check them.
 */
import { appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('--version')) {
	console.log('0.0.0 (stand-in Claude Code)');
	process.exit(0);
}
const after = (flag: string): string | null => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? null) : null);
const sessionId = after('--resume') ?? after('--session-id') ?? 'none';
if (after('--resume') === 'gone-session') {
	console.error('No conversation found with session ID: gone-session');
	process.exit(1);
}

/** Answers one message. `nth` counts messages within this run, so a test can tell a kept-open run from a fresh one. */
async function answer(given: string, nth: number): Promise<void> {
// Relayer puts a line saying when the message was sent above what the person wrote; keep the two apart.
const stamped = /^\[Sent [^\]\n]*\]\n\n/.exec(given);
const stamp = stamped ? stamped[0].trim() : null;
const text = stamped ? given.slice(stamped[0].length) : given;
if (process.env.FAKE_CLAUDE_LOG) {
	appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ args, text, stamp, nth, pid: process.pid, cwd: process.cwd(), hasApiKey: 'ANTHROPIC_API_KEY' in process.env, channel: process.env.LIFEOS_NOTIFICATION_CHANNEL ?? null })}\n`);
}
if (text === 'sleep') await new Promise((r) => setTimeout(r, 60_000));
if (text === 'crash') {
	console.error('stand-in failure: something broke');
	process.exit(1);
}
const result = text === 'long' ? `${'word '.repeat(1200)}\n\n${'more '.repeat(600)}`.trim() : `${after('--resume') || nth > 1 ? 'continuing' : 'new'}: ${text}`;
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: sessionId }));
}

if (after('--input-format') === 'stream-json') {
	// A run kept open: one JSON line per message on standard input, until the input closes.
	let nth = 0;
	let buffer = '';
	const decoder = new TextDecoder();
	for await (const chunk of Bun.stdin.stream()) {
		buffer += decoder.decode(chunk, { stream: true });
		for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
			const line = buffer.slice(0, end).trim();
			buffer = buffer.slice(end + 1);
			if (!line) continue;
			console.log(JSON.stringify({ type: 'system', subtype: 'init' }));
			await answer(String((JSON.parse(line) as { message: { content: string } }).message.content).trim(), ++nth);
		}
	}
} else {
	await answer((await Bun.stdin.text()).trim(), 1);
}
