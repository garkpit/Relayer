/** Telegram refuses a message longer than this many characters. */
export const TELEGRAM_MAX = 4096;

/**
 * Splits a long answer into pieces Telegram will take, breaking at a blank line where there is one, else
 * at a line end, else at a space, and only inside a word when there is nothing better.
 */
export function splitText(text: string, max: number = TELEGRAM_MAX): string[] {
	const pieces: string[] = [];
	let rest = text.trim();
	while (rest.length > max) {
		const window = rest.slice(0, max + 1);
		let cut = window.lastIndexOf('\n\n');
		if (cut < max / 2) cut = window.lastIndexOf('\n');
		if (cut < max / 2) cut = window.lastIndexOf(' ');
		if (cut < max / 2) cut = max;
		// Never cut between the two halves of an emoji or other character stored as a pair.
		if (cut === max && /[\uD800-\uDBFF]/.test(rest[cut - 1] ?? '')) cut -= 1;
		pieces.push(rest.slice(0, cut).trimEnd());
		rest = rest.slice(cut).trimStart();
	}
	if (rest) pieces.push(rest);
	return pieces;
}
