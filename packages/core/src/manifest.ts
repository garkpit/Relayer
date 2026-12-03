/**
 * Checks a `relay.json`. One schema (Zod) is the single definition: it yields the checker, the plain
 * error lines people read, and the JSON Schema file editors use (`relay.schema.json`).
 */
import { z } from 'zod';
import { RELAY_SPEC_VERSION, TRANSPORTS, type RelayManifest } from './spec.ts';

const NAME = /^[a-z][a-z0-9-]{1,31}$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
const HOST = /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** A path that stays inside the Relay's folder: relative, no `..`, no backslashes, a TypeScript or JavaScript file. */
function staysInside(path: string): boolean {
	if (path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)) return false;
	const parts = path.split('/');
	return parts.every((p) => p !== '' && p !== '..' && p !== '.') && /\.(?:ts|js|mjs)$/.test(path);
}

const secretSchema = z.strictObject({
	name: z.string().regex(SECRET_NAME, 'must be upper-case letters, digits and underscores, e.g. TELEGRAM_BOT_TOKEN'),
	description: z.string().min(10, 'say what the secret is and where to get it (at least 10 characters)').max(300),
	required: z.boolean()
});

export const manifestSchema = z.strictObject({
	$schema: z.string().optional(),
	relay: z.literal(RELAY_SPEC_VERSION, { error: `must be ${RELAY_SPEC_VERSION}, the version of the Relay contract this checker knows` }),
	name: z.string().regex(NAME, 'must be 2 to 32 lower-case letters, digits or hyphens, starting with a letter, e.g. telegram'),
	version: z.string().regex(SEMVER, 'must be a version like 0.1.0'),
	title: z.string().min(1).max(40),
	description: z.string().min(10, 'say in a sentence what the Relay does (at least 10 characters)').max(300),
	transport: z.enum(TRANSPORTS, { error: `must be one of: ${TRANSPORTS.join(', ')}` }),
	entry: z.string().refine(staysInside, 'must be a .ts or .js file inside the Relay folder, written as a relative path with no ".."'),
	secrets: z
		.array(secretSchema)
		.max(16)
		.refine((list) => new Set(list.map((s) => s.name)).size === list.length, 'lists the same secret name twice'),
	permissions: z.strictObject({
		network: z.array(z.string().regex(HOST, 'must be a host name such as api.telegram.org')).max(32),
		listen: z.number().int().min(1024, 'must be a port from 1024 to 65535').max(65535, 'must be a port from 1024 to 65535').optional()
	})
});

/** One thing wrong with a manifest: where, and what to do about it. */
export interface ManifestProblem {
	/** The field, e.g. `secrets[0].name`, or `relay.json` for the file as a whole. */
	readonly field: string;
	readonly message: string;
}

export type ManifestResult = { readonly ok: true; readonly manifest: RelayManifest } | { readonly ok: false; readonly problems: readonly ManifestProblem[] };

function fieldPath(path: ReadonlyArray<PropertyKey>): string {
	if (path.length === 0) return 'relay.json';
	return path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`)).join('');
}

/** Checks a parsed manifest. A webhook Relay must say which port it listens on. */
export function checkManifest(value: unknown): ManifestResult {
	const parsed = manifestSchema.safeParse(value);
	if (!parsed.success) {
		const problems = parsed.error.issues.map((issue): ManifestProblem => {
			if (issue.code === 'unrecognized_keys') {
				const keys = issue.keys.map((k) => `"${k}"`).join(', ');
				return { field: fieldPath(issue.path), message: `has ${issue.keys.length === 1 ? 'a field' : 'fields'} the contract does not know: ${keys}. Remove ${issue.keys.length === 1 ? 'it' : 'them'} or check the spelling.` };
			}
			if (issue.code === 'invalid_type' && issue.input === undefined) return { field: fieldPath(issue.path), message: 'is missing' };
			return { field: fieldPath(issue.path), message: issue.message };
		});
		return { ok: false, problems };
	}
	const { $schema: _schema, ...manifest } = parsed.data;
	if (manifest.transport === 'webhook' && manifest.permissions.listen === undefined) {
		return { ok: false, problems: [{ field: 'permissions.listen', message: 'is missing: a webhook Relay must say which port it listens on' }] };
	}
	return { ok: true, manifest };
}

/** Checks the text of a `relay.json` file. */
export function checkManifestText(text: string): ManifestResult {
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch (err) {
		return { ok: false, problems: [{ field: 'relay.json', message: `is not valid JSON (${err instanceof Error ? err.message : String(err)})` }] };
	}
	return checkManifest(value);
}

/** The JSON Schema for `relay.json`, for editors and for tools not written in TypeScript. */
export function manifestJsonSchema(): Record<string, unknown> {
	return {
		$id: 'https://github.com/garkpit/Relayer/blob/main/relay.schema.json',
		title: 'Relay manifest (relay.json)',
		...(z.toJSONSchema(manifestSchema) as Record<string, unknown>)
	};
}
