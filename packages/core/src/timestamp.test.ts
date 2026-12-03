import { describe, expect, test } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSchema } from './config.ts';
import { SessionStore } from './sessions.ts';
import { describeGap, describeMoment, describeMomentShort, replyStampLine, splitReplyStamp, splitStamp, stampLine, stampMessage, stampReply } from './timestamp.ts';

const at = (iso: string) => new Date(iso);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('the time put on every message', () => {
	test('a gap is said in words, to its two largest parts', () => {
		expect(describeGap(0)).toBe('less than a second');
		expect(describeGap(400)).toBe('less than a second');
		expect(describeGap(SECOND)).toBe('1 second');
		expect(describeGap(20 * SECOND)).toBe('20 seconds');
		expect(describeGap(20 * MINUTE)).toBe('20 minutes');
		expect(describeGap(20 * MINUTE + 5 * SECOND)).toBe('20 minutes 5 seconds');
		expect(describeGap(3 * HOUR + 12 * MINUTE + 40 * SECOND)).toBe('3 hours 12 minutes');
		expect(describeGap(2 * DAY + 5 * MINUTE)).toBe('2 days');
		expect(describeGap(DAY + HOUR)).toBe('1 day 1 hour');
		expect(describeGap(20 * 365 * DAY + 40 * DAY)).toBe('20 years 40 days');
		expect(describeGap(-5 * MINUTE)).toBe('less than a second');
	});

	test('a moment is written in full in the zone asked for, summer and winter', () => {
		expect(describeMoment(at('2026-12-03T07:41:20Z'), 'Europe/London')).toBe('Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London)');
		expect(describeMoment(at('2026-07-03T07:41:20Z'), 'Europe/London')).toBe('Friday 3 July 2026 at 08:41:20 (UTC+01:00, Europe/London)');
		expect(describeMoment(at('2026-12-03T12:00:00Z'), 'America/New_York')).toBe('Thursday 3 December 2026 at 07:00:00 (UTC-05:00, America/New_York)');
		expect(describeMoment(at('2026-12-03T23:30:00Z'), 'Asia/Tokyo')).toBe('Friday 4 December 2026 at 08:30:00 (UTC+09:00, Asia/Tokyo)');
	});

	test('the line says when it was sent and how long after the previous message', () => {
		const base = { sentAt: at('2026-12-03T07:41:20Z'), receivedAt: at('2026-12-03T07:41:21Z'), timeZone: 'Europe/London' };
		expect(stampLine({ ...base, previousAt: null })).toBe('[Sent Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London). No earlier message from this person is on record here.]');
		expect(stampLine({ ...base, previousAt: at('2026-12-03T07:41:00Z') })).toBe('[Sent Thursday 3 December 2026 at 07:41:20 (UTC+00:00, Europe/London). Their previous message here was sent 20 seconds earlier.]');
		expect(stampLine({ ...base, previousAt: at('2026-12-03T07:21:20Z') })).toContain('was sent 20 minutes earlier.');
		expect(stampLine({ ...base, previousAt: at('2006-12-08T07:41:20Z') })).toContain('was sent 20 years earlier.');
	});

	test('a message held up on the way says so; one that arrives promptly does not', () => {
		const base = { sentAt: at('2026-12-03T07:00:00Z'), previousAt: null, timeZone: 'Europe/London' };
		expect(stampLine({ ...base, receivedAt: at('2026-12-03T07:00:59Z') })).not.toContain('delayed');
		expect(stampLine({ ...base, receivedAt: at('2026-12-03T07:14:00Z') })).toEndWith('It was delayed on the way and arrived 14 minutes after it was sent.]');
	});

	test('a previous message with a later time than this one (clocks disagree) is left out, not shown as a negative gap', () => {
		const line = stampLine({ sentAt: at('2026-12-03T07:00:00Z'), previousAt: at('2026-12-03T07:00:05Z'), receivedAt: at('2026-12-03T07:00:00Z'), timeZone: 'UTC' });
		expect(line).toBe('[Sent Thursday 3 December 2026 at 07:00:00 (UTC+00:00, UTC).]');
	});

	test('what the person wrote is kept exactly, and the line can be taken off again', () => {
		const wrote = '  [Sent by me]\n\nline two ]\n';
		const stamped = stampMessage(wrote, { sentAt: at('2026-12-03T07:00:00Z'), previousAt: null, receivedAt: at('2026-12-03T07:00:00Z'), timeZone: 'UTC' });
		expect(stamped.endsWith(`\n\n${wrote}`)).toBe(true);
		expect(splitStamp(stamped)).toEqual({ stamp: '[Sent Thursday 3 December 2026 at 07:00:00 (UTC+00:00, UTC). No earlier message from this person is on record here.]', text: wrote });
		expect(splitStamp('no stamp here')).toEqual({ stamp: null, text: 'no stamp here' });
	});

	test('the time of the previous message is remembered even after the conversation has gone quiet', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'relayer-stamp-'));
		let now = at('2026-12-01T10:00:05Z');
		const sessions = new SessionStore(dir, 240, () => now);
		expect(await sessions.lastMessageAt('chat')).toBeNull();
		await sessions.remember('chat', 'run-1', at('2026-12-01T10:00:00Z'));
		now = at('2026-12-03T10:00:00Z');
		expect(await sessions.current('chat')).toBeNull();
		expect((await sessions.lastMessageAt('chat'))!.toISOString()).toBe('2026-12-01T10:00:00.000Z');
		// A record written before this was added has no such time.
		await writeFile(join(dir, 'sessions.json'), JSON.stringify({ old: { sessionId: 'run-0', lastAt: '2026-12-01T10:00:00.000Z' } }));
		expect(await sessions.lastMessageAt('old')).toBeNull();
	});

	test('the line also says how long the person took to answer the last reply, when one is on record', () => {
		const base = { sentAt: at('2026-12-03T07:41:20Z'), previousAt: at('2026-12-03T07:41:00Z'), receivedAt: at('2026-12-03T07:41:21Z'), timeZone: 'Europe/London' };
		expect(stampLine({ ...base, lastReplyAt: at('2026-12-03T07:41:08Z') })).toEndWith('Their previous message here was sent 20 seconds earlier. Your last reply here was sent 12 seconds before this message.]');
		expect(stampLine({ ...base, lastReplyAt: null })).not.toContain('Your last reply');
		// A reply timed after this message (they wrote again before the answer went out) is left out.
		expect(stampLine({ ...base, lastReplyAt: at('2026-12-03T07:41:30Z') })).not.toContain('Your last reply');
	});

	test('a reply goes out under a short line saying when it was sent, and the line can be taken off again', () => {
		expect(describeMomentShort(at('2026-12-03T07:41:29Z'), 'Europe/London')).toBe('Thu 3 Dec 2026, 07:41:29 (UTC+00:00)');
		expect(describeMomentShort(at('2026-07-03T07:41:29Z'), 'Europe/London')).toBe('Fri 3 Jul 2026, 08:41:29 (UTC+01:00)');
		expect(describeMomentShort(at('2026-09-30T23:30:00Z'), 'Asia/Tokyo')).toBe('Thu 1 Oct 2026, 08:30:00 (UTC+09:00)');
		expect(replyStampLine(at('2026-12-03T07:41:29Z'), 'Europe/London')).toBe('[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]');
		const wrote = '[not a time]\n\nSecond paragraph.\n';
		const stamped = stampReply(wrote, at('2026-12-03T07:41:29Z'), 'Europe/London');
		expect(stamped).toBe(`[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]\n\n${wrote}`);
		expect(splitReplyStamp(stamped)).toEqual({ stamp: '[Thu 3 Dec 2026, 07:41:29 (UTC+00:00)]', text: wrote });
		expect(splitReplyStamp(wrote)).toEqual({ stamp: null, text: wrote });
		// Every month's short name is recognised when the line is taken off.
		for (let month = 0; month < 12; month++) expect(splitReplyStamp(stampReply('x', new Date(Date.UTC(2026, month, 15, 12)), 'UTC')).text).toBe('x');
	});

	test('the time a reply went out is remembered beside the run, and a later message keeps it', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'relayer-stamp-'));
		const sessions = new SessionStore(dir, 240, () => at('2026-12-03T10:00:10Z'));
		expect(await sessions.lastReplyAt('chat')).toBeNull();
		await sessions.repliedAt('chat', at('2026-12-03T10:00:09Z'));
		expect(await sessions.lastReplyAt('chat')).toBeNull();
		await sessions.remember('chat', 'run-1', at('2026-12-03T10:00:00Z'));
		await sessions.repliedAt('chat', at('2026-12-03T10:00:09Z'));
		await sessions.remember('chat', 'run-1', at('2026-12-03T10:00:30Z'));
		expect((await sessions.lastReplyAt('chat'))!.toISOString()).toBe('2026-12-03T10:00:09.000Z');
	});

	test('the settings can switch the line off or name a time zone, and refuse a zone that does not exist', () => {
		expect(configSchema.parse({}).assistant).toMatchObject({ timestamps: true, replyTimestamps: true });
		expect(configSchema.parse({ assistant: { replyTimestamps: false } }).assistant).toMatchObject({ timestamps: true, replyTimestamps: false });
		expect(configSchema.parse({ assistant: { timestamps: false, timeZone: 'Asia/Tokyo' } }).assistant).toMatchObject({ timestamps: false, timeZone: 'Asia/Tokyo' });
		expect(configSchema.safeParse({ assistant: { timeZone: 'Mars/Olympus' } }).success).toBe(false);
	});
});
