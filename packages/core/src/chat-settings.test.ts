import { describe, expect, test } from 'bun:test';
import { CHAT_SETTINGS, detailMenu, findSetting, overviewMenu, parseChatCommand } from './chat-settings.ts';
import { configSchema } from './config.ts';

describe('settings changed from the chat', () => {
	test('the commands are read exactly, whatever the capitals, and a bot name on the command is dropped', () => {
		expect(parseChatCommand('/settings')).toEqual({ kind: 'overview' });
		expect(parseChatCommand('  /Settings@my_bot ')).toEqual({ kind: 'overview' });
		expect(parseChatCommand('/settings model')).toEqual({ kind: 'detail', name: 'model' });
		expect(parseChatCommand('/settings new')).toEqual({ kind: 'overview', fresh: true });
		expect(parseChatCommand('/set model sonnet')).toEqual({ kind: 'set', name: 'model', word: 'sonnet' });
		expect(parseChatCommand('/set')).toEqual({ kind: 'help-set' });
		expect(parseChatCommand('/set model')).toEqual({ kind: 'help-set' });
		for (const text of ['settings', 'what are my /settings', '/settings one two', '/set a b c', '/setting', '/start', 'hello']) expect(parseChatCommand(text)).toBeNull();
	});

	test('every choice is a value the settings file accepts, and every button fits what a channel can carry', () => {
		for (const setting of CHAT_SETTINGS) {
			for (const option of setting.options) {
				const assistant = option.value === undefined ? {} : { [setting.key]: option.value };
				expect(configSchema.safeParse({ assistant }).success).toBe(true);
				expect(`/set ${setting.name} ${option.word}`.length).toBeLessThanOrEqual(64);
			}
			expect(findSetting(setting.name.toUpperCase())).toBe(setting);
		}
	});

	test('nothing that widens what a texted message can do on the computer is on the list', () => {
		const keys = CHAT_SETTINGS.map((s) => s.key as string);
		for (const locked of ['tools', 'mcpServers', 'command', 'extraArgs', 'keepApiKey']) expect(keys).not.toContain(locked);
	});

	test('the menus show the current value and mark it among the choices', () => {
		const config = configSchema.parse({ assistant: { model: 'sonnet', keepOpenMinutes: 60, effort: 'low' } }).assistant;
		expect(overviewMenu(config).plain).toContain('Model: sonnet\n  change: /settings model\nThinking: low');
		expect(overviewMenu(config).choices.map((row) => row[0]!.label).slice(0, 4)).toEqual(['Model: sonnet', 'Thinking: low', 'Desk hooks: on', 'Kept ready: 1 hour']);
		const detail = detailMenu(findSetting('model')!, config);
		expect(detail.choices.flat().map((c) => c.label)).toEqual(['your default', 'opus', '✓ sonnet', 'haiku', '‹ All settings']);
		expect(detail.plain).toContain('/set model haiku');
		// A value typed into the file by hand that is not one of the choices is still shown as it is.
		expect(overviewMenu(configSchema.parse({ assistant: { model: 'fable', keepOpenMinutes: 7 } }).assistant).choices.map((row) => row[0]!.label).slice(0, 4)).toEqual(['Model: fable', 'Thinking: your default', 'Desk hooks: on', 'Kept ready: 7']);
	});
});
