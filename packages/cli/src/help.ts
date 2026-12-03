/** Help text, made from the command table. */
import { COMMANDS, ENVIRONMENT, EXIT_CODES, type CommandSpec } from './commands.ts';
import { columns, type Style } from './style.ts';

export const usageLine = (c: CommandSpec): string => ['relayer', c.name, c.args, ...c.flags.map((f) => `[--${f.name}]`)].filter(Boolean).join(' ');

export function overview(s: Style): string {
	return [
		`${s.bold('relayer')}: text your LifeOS assistant over message channels such as Telegram.`,
		'',
		s.bold('Usage'),
		'  relayer <command> [arguments] [flags]',
		'',
		s.bold('Commands'),
		...columns(COMMANDS.map((c) => [c.name, c.summary] as const), '  ', s.cyan),
		'',
		s.bold('First time'),
		...columns([
			['relayer list', 'see which Relays are installed'],
			['relayer doctor', 'see what still needs setting up'],
			['relayer pair telegram', 'allow your own account'],
			['relayer install-launchd', 'keep it running']
		]),
		'',
		`Run ${s.cyan('relayer help <command>')} for the details of one command.`
	].join('\n');
}

export function commandHelp(c: CommandSpec, s: Style): string {
	const lines = [`${s.bold(`relayer ${c.name}`)}: ${c.summary}`, '', s.bold('Usage'), `  ${usageLine(c)}`, '', c.detail];
	const flags: [string, string][] = [...c.flags.map((f): [string, string] => [`${f.short ? `-${f.short}, ` : ''}--${f.name}`, f.help]), ['-h, --help', 'Show this help.']];
	lines.push('', s.bold('Flags'), ...columns(flags));
	lines.push('', s.bold('Examples'), ...columns(c.examples.map((e) => [e.command, s.dim(e.note)] as const)));
	if (c.name === 'help') {
		lines.push('', s.bold('Exit codes'), ...columns(EXIT_CODES.map((e) => [String(e.code), e.meaning] as const)));
		lines.push('', s.bold('Environment'), ...columns(ENVIRONMENT.map((e) => [e.name, e.meaning] as const)));
	}
	return lines.join('\n');
}

/** docs/cli.md: the same table as a page. */
export function cliDoc(): string {
	const out = [
		'# The `relayer` command',
		'',
		'> Generated from `packages/cli/src/commands.ts` by `bun run docs`. Do not edit by hand; `bun run check` fails when this page is out of date.',
		'',
		'`relayer` lists, checks, pairs and runs Relays: message channel add-ons, such as Telegram, that let you text your LifeOS assistant.',
		'',
		'| Command | What it does |',
		'|---------|--------------|',
		...COMMANDS.map((c) => `| [\`${c.name}\`](#relayer-${c.name}) | ${c.summary} |`),
		''
	];
	for (const c of COMMANDS) {
		out.push(`## relayer ${c.name}`, '', c.summary + '.', '', '```', usageLine(c), '```', '', c.detail, '');
		out.push('| Flag | What it does |', '|------|--------------|', ...c.flags.map((f) => `| \`${f.short ? `-${f.short}`+', ' : ''}--${f.name}\` | ${f.help} |`), '| `-h, --help` | Show the help for this command. |', '');
		out.push('Examples:', '', '```', ...columns(c.examples.map((e) => [e.command, `# ${e.note}`] as const), ''), '```', '');
	}
	out.push('## Exit codes', '', '| Code | Meaning |', '|------|---------|', ...EXIT_CODES.map((e) => `| ${e.code} | ${e.meaning} |`), '');
	out.push('## Environment', '', '| Variable | Meaning |', '|----------|---------|', ...ENVIRONMENT.map((e) => `| \`${e.name}\` | ${e.meaning} |`), '');
	return out.join('\n');
}
