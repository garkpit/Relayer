import { describe, expect, test } from 'bun:test';
import { checkManifest, checkManifestText, manifestJsonSchema } from './manifest.ts';
import { validManifest } from './testing/fixtures.ts';

const problemsOf = (value: unknown): string[] => {
	const r = checkManifest(value);
	return r.ok ? [] : r.problems.map((p) => `${p.field} ${p.message}`);
};

describe('relay.json checker', () => {
	test('accepts a valid manifest and drops $schema', () => {
		const r = checkManifest(validManifest({ $schema: 'https://example.com/relay.schema.json' }));
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect(r.manifest.name).toBe('pigeon');
			expect('$schema' in r.manifest).toBe(false);
		}
	});

	test('accepts the Telegram Relay that ships in this repository', async () => {
		const text = await Bun.file(new URL('../../../relays/TelegramRelay/relay.json', import.meta.url)).text();
		expect(checkManifestText(text).ok).toBe(true);
	});

	test.each([
		['a missing name', { name: undefined }, 'name is missing'],
		['an upper-case name', { name: 'Pigeon' }, 'name must be 2 to 32 lower-case'],
		['a contract version it does not know', { relay: 2 }, 'relay must be 1'],
		['a version that is not a version', { version: 'one' }, 'version must be a version like 0.1.0'],
		['an unknown transport', { transport: 'carrier' }, 'transport must be one of: long-poll, webhook, socket, local'],
		['an entry that climbs out of the folder', { entry: '../../evil.ts' }, 'entry must be a .ts or .js file inside the Relay folder'],
		['an absolute entry', { entry: '/etc/passwd.ts' }, 'entry must be a .ts or .js file inside the Relay folder'],
		['an entry that is not code', { entry: 'Tools/run.sh' }, 'entry must be a .ts or .js file inside the Relay folder'],
		['a lower-case secret name', { secrets: [{ name: 'token', description: 'A made-up secret.', required: true }] }, 'secrets[0].name must be upper-case'],
		['a secret with no real description', { secrets: [{ name: 'PIGEON_TOKEN', description: 'x', required: true }] }, 'secrets[0].description say what the secret is'],
		['the same secret twice', { secrets: [1, 2].map(() => ({ name: 'PIGEON_TOKEN', description: 'A made-up secret.', required: true })) }, 'secrets lists the same secret name twice'],
		['a network entry that is a URL', { permissions: { network: ['https://api.example.com/x'] } }, 'permissions.network[0] must be a host name'],
		['a privileged port', { permissions: { network: [], listen: 80 } }, 'permissions.listen must be a port from 1024 to 65535'],
		['a webhook Relay with no port', { transport: 'webhook' }, 'permissions.listen is missing: a webhook Relay must say which port'],
		['a misspelt field', { transprot: 'local' }, 'relay.json has a field the contract does not know: "transprot"']
	])('rejects %s', (_what, change, expected) => {
		const lines = problemsOf(validManifest(change as Record<string, unknown>));
		expect(lines.length).toBeGreaterThan(0);
		expect(lines.join('\n')).toContain(expected);
	});

	test('rejects text that is not JSON, and JSON that is not an object', () => {
		const bad = checkManifestText('{ "name": ');
		expect(bad.ok).toBe(false);
		if (!bad.ok) expect(bad.problems[0]!.message).toContain('is not valid JSON');
		expect(checkManifestText('[]').ok).toBe(false);
		expect(checkManifestText('null').ok).toBe(false);
	});

	test('reports every problem at once, not only the first', () => {
		expect(problemsOf(validManifest({ name: 'X', version: 'v1', transport: 'nope' })).length).toBe(3);
	});

	test('the JSON Schema names every field of the manifest', () => {
		const schema = manifestJsonSchema() as { properties: Record<string, unknown>; required: string[] };
		expect(Object.keys(schema.properties).sort()).toEqual(['$schema', 'description', 'entry', 'name', 'permissions', 'relay', 'secrets', 'title', 'transport', 'version']);
		expect(schema.required).not.toContain('$schema');
	});
});
