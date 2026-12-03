/** Colour on a terminal, plain text when piped or when NO_COLOR is set. */
export interface Style {
	bold(s: string): string;
	dim(s: string): string;
	green(s: string): string;
	red(s: string): string;
	yellow(s: string): string;
	cyan(s: string): string;
}

export function makeStyle(colour: boolean): Style {
	const wrap = (open: number, close: number) => (s: string) => (colour ? `\x1b[${open}m${s}\x1b[${close}m` : s);
	return { bold: wrap(1, 22), dim: wrap(2, 22), green: wrap(32, 39), red: wrap(31, 39), yellow: wrap(33, 39), cyan: wrap(36, 39) };
}

export const wantsColour = (isTTY: boolean | undefined, env: Readonly<Record<string, string | undefined>>): boolean => Boolean(isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';

/** Pads the first column so the second lines up. `paint` colours the first column after it has been padded. */
export function columns(rows: readonly (readonly [string, string])[], indent = '  ', paint: (s: string) => string = (x) => x): string[] {
	const width = Math.max(0, ...rows.map(([a]) => a.length));
	return rows.map(([a, b]) => `${indent}${paint(a.padEnd(width))}  ${b}`.trimEnd());
}
