import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_WRONG_CODES, newPairingCode, normaliseCode, PAIRING_MINUTES, PairingStore } from './pairing.ts';
import { testHome, type TestHome } from './testing/fixtures.ts';

let home: TestHome;
let clock: Date;
let store: PairingStore;
const owner = { id: '111', name: 'Owner' };
const stranger = { id: '999', name: 'Stranger' };

beforeEach(async () => {
	home = await testHome();
	clock = new Date('2026-12-03T09:00:00Z');
	store = new PairingStore(join(home.root, 'state'), () => clock);
});
afterEach(() => home.cleanup());

describe('pairing', () => {
	test('a code is 8 characters with no look-alike letters', () => {
		for (let i = 0; i < 200; i++) expect(newPairingCode()).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
	});

	test('the right code pairs the sender, once', async () => {
		const { code } = await store.begin();
		expect(await store.isPaired(owner.id)).toBe(false);
		expect(await store.attempt(owner, code)).toBe('paired');
		expect(await store.isPaired(owner.id)).toBe(true);
		// The code is spent: a second account cannot reuse it.
		expect(await store.attempt(stranger, code)).toBe('no-code-waiting');
		expect(await store.isPaired(stranger.id)).toBe(false);
	});

	test('the code is accepted however it is typed: spaces, hyphens, lower case', async () => {
		const { code } = await store.begin();
		expect(normaliseCode(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `)).toBe(code);
		expect(await store.attempt(owner, `${code.slice(0, 4).toLowerCase()} ${code.slice(4).toLowerCase()}`)).toBe('paired');
	});

	test('with no code waiting, nothing pairs', async () => {
		expect(await store.attempt(stranger, 'ABCDEFGH')).toBe('no-code-waiting');
		expect(await store.codeWaiting()).toBe(false);
	});

	test('a code stops working after ten minutes', async () => {
		const { code } = await store.begin();
		clock = new Date(clock.getTime() + PAIRING_MINUTES * 60_000 + 1);
		expect(await store.codeWaiting()).toBe(false);
		expect(await store.attempt(owner, code)).toBe('no-code-waiting');
	});

	test('a sender who guesses wrong five times is ignored, even with the right code, while others still can pair', async () => {
		const { code } = await store.begin();
		for (let i = 0; i < MAX_WRONG_CODES; i++) expect(await store.attempt(stranger, 'WRONGWRG')).toBe('wrong-code');
		expect(await store.attempt(stranger, code)).toBe('too-many-tries');
		expect(await store.attempt(owner, code)).toBe('paired');
	});

	test('a new code replaces the old one', async () => {
		const first = await store.begin();
		const second = await store.begin();
		expect(await store.attempt(owner, first.code)).toBe('wrong-code');
		expect(await store.attempt(owner, second.code)).toBe('paired');
	});

	test('the code itself is never written to disk, and the file is private', async () => {
		const { code } = await store.begin();
		const path = join(home.root, 'state', 'pairing.json');
		expect(await readFile(path, 'utf8')).not.toContain(code);
		expect((await Bun.file(path).stat()).mode & 0o777).toBe(0o600);
	});

	test('unpairing removes one sender and says whether there was one', async () => {
		const { code } = await store.begin();
		await store.attempt(owner, code);
		expect(await store.unpair(owner.id)).toBe(true);
		expect(await store.unpair(owner.id)).toBe(false);
		expect(await store.paired()).toEqual([]);
	});
});
