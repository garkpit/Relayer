#!/usr/bin/env bun
/**
 * install.ts: put Relay+ (Telegram for the LifeOS 8 texting bridge) into an installed LifeOS 8.761.0, move it to
 * a newer copy of this folder, take it out again, or say what is installed. Works from this folder alone.
 *
 *   bun install.ts                 the command list
 *   bun install.ts install         back up every file it touches, then patch and add files
 *   bun install.ts update          after replacing this folder with a newer one
 *   bun install.ts restore         put back the stock files, exactly as they were
 *   bun install.ts status          what is installed, and whether the bridge can start
 *
 * Nothing here holds a home folder, a name or a secret: the LifeOS folder is $HOME/.claude, bun comes from PATH,
 * and the two names LifeOS filled in at install time are read from the install (or given as flags).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

const HERE = import.meta.dir;
const HOME = process.env.HOME || homedir();
const ROOT = join(HOME, ".claude");
const STORE = join(HOME, ".lifeos8-telegram"); // backups and the record of what was done; outside ~/.claude
const BACKUP = join(STORE, "backup");
const RECORD = join(STORE, "record.json");
const LIFEOS_VERSION = "8.761.0";
const LABEL = "com.lifeos.relay";
const PLIST = join(HOME, "Library", "LaunchAgents", `${LABEL}.plist`);
const STATE_DIR = join(ROOT, "LIFEOS", "USER", "RELAY", "state");
const RINGS = "LIFEOS/RINGS";
const PACK = existsSync(join(HERE, "VERSION")) ? readFileSync(join(HERE, "VERSION"), "utf8").trim() : "unknown";

// ── output ──────────────────────────────────────────────────────────────────────────────────────────────────────
const tty = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = paint("1"), dim = paint("2"), red = paint("31"), green = paint("32"), yellow = paint("33");
const say = (s = "") => console.log(s);
class Refusal extends Error { constructor(public why: string, public fix: string) { super(why); } }
const refuse = (why: string, fix: string): never => { throw new Refusal(why, fix); };

// ── help ────────────────────────────────────────────────────────────────────────────────────────────────────────
const COMMANDS: Record<string, { line: string; help: string }> = {
  install: {
    line: "back up every file it touches, then patch LifeOS and add the new files",
    help: `bun install.ts install [--dry-run] [--da-name NAME] [--principal-name NAME] [--no-launchd]

Checks first, and stops without changing anything, when: LifeOS is not ${LIFEOS_VERSION}; a file it would patch is
not the stock file; a file it would add is already there; a bridge is running; or a backup already exists in
${tilde(STORE)}.

Then it copies every file it will change into ${tilde(BACKUP)}, patches LifeOS's texting bridge, adds the new
files, and (when no ${LABEL} job exists) writes one to ${tilde(PLIST)}. It starts the bridge only when the bot
token and the settings file are already in place, and otherwise tells you the three things to fill in.
It never writes the bot token or the list of people allowed to text.

  --dry-run              run every check and show what would change; change nothing
  --da-name NAME         the assistant's name LifeOS filled in at install (default: read from LifeOS)
  --principal-name NAME  your name as LifeOS filled it in (default: read from LifeOS)
  --no-launchd           do not write a launchd job (you run the bridge some other way)`,
  },
  update: {
    line: "after you replace this folder with a newer copy, move the install to it",
    help: `bun install.ts update [--dry-run]

Stops the bridge, checks that no installed file was changed since the last install or update (a LifeOS update or
a hand edit), rebuilds every file from the stock backups and this folder's patches, writes them, and starts the
bridge again. Files the older copy added and this one does not are removed.

  --dry-run   run every check and show what would change; change nothing`,
  },
  restore: {
    line: "put LifeOS back exactly as it was before install",
    help: `bun install.ts restore [--dry-run] [--force]

Stops the bridge, puts back every stock file from ${tilde(BACKUP)}, deletes the files install added (the whole
${RINGS} folder too, when install added it), removes the launchd job if install wrote it, and moves the backup
aside so a later install can run. The bridge's settings, logs and conversations in ${tilde(STATE_DIR)} are yours
and are left in place.

  --dry-run   show what would change; change nothing
  --force     restore even when an installed file was changed since install (that change is lost)`,
  },
  status: {
    line: "what is installed, and whether the bridge can start",
    help: `bun install.ts status

Read-only. Shows the installed version, the files changed since install, the launchd job, whether a bridge is
running, and whether the bot token and settings file are in place (never their values).`,
  },
};

function tilde(p: string): string { return p.startsWith(HOME) ? `~${p.slice(HOME.length)}` : p; }

function usage(): void {
  say(`${bold("install.ts")}: Telegram for the LifeOS 8 texting bridge (${PACK})`);
  say();
  say("Usage: bun install.ts <command> [options]");
  say();
  for (const [name, c] of Object.entries(COMMANDS)) say(`  ${name.padEnd(9)} ${c.line}`);
  say();
  say("Each command takes --help. install, update and restore take --dry-run.");
}

function closest(word: string, options: string[]): string {
  const d = (a: string, b: string) => {
    const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return m[a.length][b.length];
  };
  return options.reduce((best, o) => (d(word, o) < d(word, best) ? o : best));
}

// ── facts about this Mac ────────────────────────────────────────────────────────────────────────────────────────
const uid = () => String(process.getuid?.() ?? "");
const run = (cmd: string, args: string[], opts: { cwd?: string } = {}) => spawnSync(cmd, args, { encoding: "utf8", ...opts });
const jobLoaded = () => run("launchctl", ["print", `gui/${uid()}/${LABEL}`]).status === 0;
function bridgePids(): number[] {
  const out = run("ps", ["-axo", "pid=,command="]).stdout ?? "";
  return out.split("\n").filter((l) => /LIFEOS\/RELAY\/bridge\/index\.ts/.test(l)).map((l) => Number(l.trim().split(/\s+/)[0])).filter((p) => p && p !== process.pid);
}
const lifeosVersion = () => { try { return readFileSync(join(ROOT, "LIFEOS", "VERSION"), "utf8").trim(); } catch { return undefined; } };
const tokenPresent = () => { try { return /^\s*(export\s+)?LIFEOS_RELAY_TELEGRAM_BOT_TOKEN\s*=\s*\S/m.test(readFileSync(join(ROOT, ".env"), "utf8")); } catch { return false; } };
const configPresent = () => existsSync(join(STATE_DIR, "bridge-config.json"));
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const blobId = (b: Buffer) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const readMaybe = (p: string) => (existsSync(p) ? readFileSync(p) : undefined);

async function names(flags: Flags): Promise<{ da: string; principal: string }> {
  let da = flags.daName, principal = flags.principalName;
  if (!da || !principal) {
    try {
      const id = await import(join(ROOT, "hooks", "lib", "identity.ts"));
      da ??= id.getDAName?.();
      principal ??= id.getPrincipalName?.();
    } catch { /* fall through to the refusal */ }
  }
  if (!da || !principal) refuse("could not read the assistant's name and your name from LifeOS", "pass them: --da-name NAME --principal-name NAME (as LifeOS filled them in at install)");
  return { da: da!, principal: principal! };
}

// ── the patches ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Where a path in the LifeOS repository lands in an install: LifeOS/install/USER/x → LIFEOS/USER/x, LifeOS/install/x → x. */
const installPath = (repoPath: string) => repoPath.replace(/^LifeOS\/install\/USER\//, "LIFEOS/USER/").replace(/^LifeOS\/install\//, "");

interface FileChange { path: string; created: boolean; deleted: boolean; stockBlob?: string; executable: boolean }
interface Patch { name: string; text: string; files: FileChange[] }

function loadPatches(): Patch[] {
  const dir = join(HERE, "patches");
  if (!existsSync(dir)) refuse(`no patches folder next to install.ts (${dir})`, "run install.ts from inside the lifeos8 folder it came in");
  return readdirSync(dir).filter((n) => n.endsWith(".patch")).sort().map((name) => {
    const raw = readFileSync(join(dir, name), "utf8");
    const files: FileChange[] = [];
    // Rewrite repository paths to install paths, in header lines only.
    const text = raw.split("\n").map((line) => {
      const m = line.match(/^diff --git a\/(\S+) b\/(\S+)$/);
      if (m) { files.push({ path: installPath(m[2]), created: false, deleted: false, executable: false }); return `diff --git a/${installPath(m[1])} b/${installPath(m[2])}`; }
      const cur = files[files.length - 1];
      if (cur && /^new file mode/.test(line)) { cur.created = true; cur.executable = /755$/.test(line); }
      if (cur && /^deleted file mode/.test(line)) cur.deleted = true;
      const idx = line.match(/^index ([0-9a-f]+)\.\.[0-9a-f]+/);
      if (cur && idx && cur.stockBlob === undefined) cur.stockBlob = idx[1];
      const hdr = line.match(/^(---|\+\+\+) (a|b)\/(\S+)$/);
      if (hdr) return `${hdr[1]} ${hdr[2]}/${installPath(hdr[3])}`;
      return line;
    }).join("\n");
    return { name, text, files };
  });
}

const fill = (s: string, n: { da: string; principal: string }) => s.replaceAll("{{DA_NAME}}", n.da).replaceAll("{{PRINCIPAL_NAME}}", n.principal);

/** True when an installed file is the stock file LifeOS shipped, with the two names filled in. */
function isStock(installed: Buffer, stockBlob: string, n: { da: string; principal: string }): boolean {
  if (blobId(installed).startsWith(stockBlob)) return true;
  const text = installed.toString("utf8");
  const word = (name: string) => new RegExp(`(?<![A-Za-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "g");
  const tries = [
    text.replaceAll(n.da, "{{DA_NAME}}").replaceAll(n.principal, "{{PRINCIPAL_NAME}}"),
    text.replace(word(n.da), "{{DA_NAME}}").replace(word(n.principal), "{{PRINCIPAL_NAME}}"),
  ];
  return tries.some((t) => blobId(Buffer.from(t, "utf8")).startsWith(stockBlob));
}

interface Plan {
  writes: Map<string, { content: Buffer; executable: boolean }>; // final files
  patched: string[]; // stock LifeOS files changed (backed up)
  added: string[]; // files that did not exist before
  skipped: string[]; // LifeOS files absent from this install (only USER docs may be)
  ringsAdded: boolean;
}

/**
 * Build every final file in a scratch folder: the base is the installed stock file (install), the stock backup
 * (update), or the stock rings folder shipped here (when the install has no LIFEOS/RINGS). Then every patch is
 * applied in order with git apply, which refuses any hunk that does not match exactly.
 */
function build(patches: Patch[], n: { da: string; principal: string }, base: (path: string) => Buffer | undefined, ringsAdded: boolean, checkStock: boolean): Plan {
  const plan: Plan = { writes: new Map(), patched: [], added: [], skipped: [], ringsAdded };
  const first = new Map<string, FileChange>();
  for (const p of patches) for (const f of p.files) if (!first.has(f.path)) first.set(f.path, f);
  const work = mkdtempSync(join(tmpdir(), "lifeos8-telegram-"));
  const tree = join(work, "tree");
  try {
    mkdirSync(tree);
    const put = (rel: string, b: Buffer) => { mkdirSync(dirname(join(tree, rel)), { recursive: true }); writeFileSync(join(tree, rel), b); };
    if (ringsAdded) {
      const stock = join(HERE, "stock", RINGS);
      if (!existsSync(stock)) refuse(`this install has no ${RINGS} folder and the stock copy is missing here (${stock})`, "use a complete lifeos8 folder");
      for (const rel of walk(stock)) { put(join(RINGS, rel), Buffer.from(fill(readFileSync(join(stock, rel), "utf8"), n))); plan.added.push(join(RINGS, rel)); }
    }
    for (const [path, f] of first) {
      if (ringsAdded && path.startsWith(`${RINGS}/`)) { if (f.created) plan.added.push(path); continue; }
      const now = base(path);
      if (f.created) {
        if (existsSync(join(ROOT, path)) && checkStock) refuse(`${path} already exists, and this would add it`, "it is not from stock LifeOS 8.761.0: move it away, or restore a stock install first");
        plan.added.push(path);
        continue;
      }
      if (!now) {
        if (path.startsWith("LIFEOS/USER/")) { plan.skipped.push(path); continue; }
        refuse(`${path} is missing from this LifeOS install`, `reinstall LifeOS ${LIFEOS_VERSION}, or put that file back`);
      }
      if (checkStock && f.stockBlob && !isStock(now!, f.stockBlob, n)) {
        refuse(`${path} is not the stock LifeOS ${LIFEOS_VERSION} file (changed by hand, by another patch, or the names differ)`, `put the stock file back, or pass --da-name and --principal-name if LifeOS filled other names; nothing was changed`);
      }
      put(path, now!);
      plan.patched.push(path);
    }
    const exclude = plan.skipped.flatMap((s) => ["--exclude", s]);
    for (const p of patches) {
      const file = join(work, p.name);
      writeFileSync(file, fill(p.text, n));
      const r = run("git", ["apply", "-p1", "--whitespace=nowarn", ...exclude, file], { cwd: tree });
      if (r.error) refuse("git is not installed", "install the Xcode command line tools (xcode-select --install) and try again");
      if (r.status !== 0) refuse(`patch ${p.name} does not apply: ${(r.stderr || "").trim().split("\n")[0]}`, "a file is not stock LifeOS 8.761.0; nothing was changed");
    }
    const exec = new Set([...first.values()].filter((f) => f.executable).map((f) => f.path));
    for (const rel of [...plan.patched, ...plan.added]) {
      const p = join(tree, rel);
      if (existsSync(p)) plan.writes.set(rel, { content: readFileSync(p), executable: exec.has(rel) });
    }
    for (const [path, f] of first) if (f.deleted) plan.writes.delete(path);
    return plan;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function walk(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, join(prefix, e.name)) : [join(prefix, e.name)])).sort();
}

// ── the record ──────────────────────────────────────────────────────────────────────────────────────────────────
interface Record_ {
  pack: string; lifeos: string; installedAt: string; updatedAt?: string;
  names: { da: string; principal: string };
  patched: string[]; added: string[]; skipped: string[]; ringsAdded: boolean;
  hashes: Record<string, string>; // sha256 of each file as written
  plist: "ours" | "existing" | "none";
  sessionsMoved: boolean;
}
const readRecord = (): Record_ | undefined => (existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, "utf8")) : undefined);
const writeRecord = (r: Record_) => { mkdirSync(STORE, { recursive: true, mode: 0o700 }); writeFileSync(RECORD, `${JSON.stringify(r, null, 2)}\n`, { mode: 0o600 }); };
const drifted = (r: Record_) => Object.entries(r.hashes).filter(([rel, h]) => { const b = readMaybe(join(ROOT, rel)); return !b || sha256(b) !== h; }).map(([rel]) => rel);

// ── changes on disk ─────────────────────────────────────────────────────────────────────────────────────────────
function writeFiles(plan: Plan): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const [rel, w] of plan.writes) {
    const p = join(ROOT, rel);
    mkdirSync(dirname(p), { recursive: true });
    const mode = existsSync(p) ? statSync(p).mode & 0o777 : w.executable ? 0o755 : 0o644;
    writeFileSync(p, w.content);
    chmodSync(p, w.executable ? 0o755 : mode);
    hashes[rel] = sha256(w.content);
  }
  return hashes;
}

function removeAdded(paths: string[]): void {
  for (const rel of paths) rmSync(join(ROOT, rel), { force: true });
  // Then any folder that is now empty, deepest first, never above ~/.claude.
  const dirs = [...new Set(paths.flatMap((rel) => { const out: string[] = []; let d = dirname(rel); while (d && d !== ".") { out.push(d); d = dirname(d); } return out; }))].sort((a, b) => b.length - a.length);
  for (const d of dirs) { try { const p = join(ROOT, d); if (existsSync(p) && readdirSync(p).length === 0) rmdirSync(p); } catch { /* not empty */ } }
}

function writePlist(): void {
  const bun = Bun.which("bun") ?? process.execPath;
  const t = readFileSync(join(HERE, "com.lifeos.relay.plist.template"), "utf8").replaceAll("{{HOME}}", HOME).replaceAll("{{BUN}}", bun).replaceAll("{{BUN_DIR}}", dirname(bun));
  mkdirSync(dirname(PLIST), { recursive: true });
  writeFileSync(PLIST, t, { mode: 0o644 });
  mkdirSync(join(ROOT, "LIFEOS", "MEMORY", "STATE"), { recursive: true });
}

function stopJob(): void {
  if (jobLoaded()) run("launchctl", ["bootout", `gui/${uid()}/${LABEL}`]);
  for (let i = 0; i < 20 && bridgePids().length; i++) Bun.sleepSync(250);
}

function startJob(): "started" | "not ready" | "no job" {
  if (!existsSync(PLIST)) return "no job";
  if (!tokenPresent() || !configPresent()) return "not ready";
  const r = jobLoaded() ? run("launchctl", ["kickstart", "-k", `gui/${uid()}/${LABEL}`]) : run("launchctl", ["bootstrap", `gui/${uid()}`, PLIST]);
  return r.status === 0 ? "started" : "not ready";
}

function fillInSteps(): void {
  say(bold("Before the bridge can start, fill in three things:"));
  say(`  1. Your bot's token: create a bot with @BotFather in Telegram, then add a line to ${tilde(join(ROOT, ".env"))}:`);
  say("       LIFEOS_RELAY_TELEGRAM_BOT_TOKEN=<the token BotFather gave you>");
  say(`  2. Who may text it: copy ${tilde(join(STATE_DIR, "bridge-config.telegram.example.json"))}`);
  say(`     to ${tilde(join(STATE_DIR, "bridge-config.json"))} (chmod 600), and put your own tg:<numeric Telegram id>`);
  say("     in allowFrom and in ownChannels.numbers. Every value in the example is made up. To find your id, send");
  say("     your bot any text, then run: bun --env-file ~/.claude/.env ~/.claude/LIFEOS/RELAY/bridge/telegram.ts ids");
  say(`  3. Your ring: in your ring-0.yaml (Security Rings), put the same tg:<id> on the telegram: line of your entry.`);
  say("  If you have never set up LifeOS texting before, also pin the allowlist and set the countersign (the");
  say("  passphrase that unlocks risky actions from the phone), as the guide's § Fill in says.");
  say(`  Then start it: launchctl bootstrap gui/$(id -u) ${tilde(PLIST)}   (or run: bun install.ts status)`);
  say(`  The full guide, § Telegram: ${tilde(join(ROOT, "LIFEOS", "DOCUMENTATION", "Setup", "Relay.md"))}`);
}

function showPlan(plan: Plan, verb: string): void {
  say(`${verb}: ${plan.patched.length} LifeOS files patched, ${plan.added.length} files added${plan.ringsAdded ? ` (the whole ${RINGS} folder among them)` : ""}${plan.skipped.length ? `, ${plan.skipped.length} skipped (not in this install: ${plan.skipped.join(", ")})` : ""}.`);
  for (const rel of plan.patched) say(dim(`  patch ${rel}`));
  for (const rel of plan.added) say(dim(`  add   ${rel}`));
}

// ── commands ────────────────────────────────────────────────────────────────────────────────────────────────────
interface Flags { dryRun: boolean; force: boolean; noLaunchd: boolean; daName?: string; principalName?: string }

async function install(flags: Flags): Promise<void> {
  const v = lifeosVersion();
  if (!v) refuse(`no LifeOS install found at ${tilde(ROOT)} (no LIFEOS/VERSION)`, "install LifeOS 8.761.0 first");
  if (v !== LIFEOS_VERSION) refuse(`this patch is for LifeOS ${LIFEOS_VERSION}, and this install is ${v}`, "use a lifeos8 folder made for your LifeOS version; nothing was changed");
  if (existsSync(STORE)) refuse(`a backup already exists in ${tilde(STORE)}`, "it is already installed: run `bun install.ts status`, then `update` or `restore`");
  const pids = bridgePids();
  if (pids.length) refuse(`a texting bridge is running (pid ${pids.join(", ")})`, `stop it first: launchctl bootout gui/$(id -u)/${LABEL}`);
  const n = await names(flags);
  const ringsAdded = !existsSync(join(ROOT, RINGS));
  const plan = build(loadPatches(), n, (rel) => readMaybe(join(ROOT, rel)), ringsAdded, true);
  showPlan(plan, flags.dryRun ? "Would install" : "Installing");
  const plist: Record_["plist"] = existsSync(PLIST) ? "existing" : flags.noLaunchd ? "none" : "ours";
  say(dim(plist === "ours" ? `  write ${tilde(PLIST)}` : plist === "existing" ? `  keep the ${LABEL} job already in ${tilde(PLIST)}` : "  no launchd job (--no-launchd)"));
  if (flags.dryRun) { say(green("Dry run: every check passed; nothing was changed.")); return; }

  // Back up first: every stock file it will overwrite, and the old bridge's sessions (Relay+ starts fresh ones).
  mkdirSync(BACKUP, { recursive: true, mode: 0o700 });
  for (const rel of plan.patched) { mkdirSync(dirname(join(BACKUP, rel)), { recursive: true }); cpSync(join(ROOT, rel), join(BACKUP, rel), { preserveTimestamps: true }); }
  const sessions = join(STATE_DIR, "sessions.json");
  const sessionsMoved = existsSync(sessions);
  if (sessionsMoved) { mkdirSync(join(BACKUP, "state"), { recursive: true }); renameSync(sessions, join(BACKUP, "state", "sessions.json")); }
  writeRecord({ pack: PACK, lifeos: v!, installedAt: new Date().toISOString(), names: n, patched: plan.patched, added: plan.added, skipped: plan.skipped, ringsAdded, hashes: {}, plist, sessionsMoved });

  const hashes = writeFiles(plan);
  if (plist === "ours") writePlist();
  writeRecord({ ...readRecord()!, hashes });
  say(green(`Installed ${PACK}. Backups: ${tilde(BACKUP)}.`));
  const started = startJob();
  if (started === "started") say(green(`The bridge is starting (${LABEL}). Log: ${tilde(join(STATE_DIR, "bridge.log"))}`));
  else if (started === "no job") say(yellow("No launchd job was written: start the bridge your own way (see Setup/Relay.md)."));
  else fillInSteps();
}

async function update(flags: Flags): Promise<void> {
  const r = readRecord();
  if (!r) refuse(`nothing is installed (no record in ${tilde(STORE)})`, "run `bun install.ts install`");
  const v = lifeosVersion();
  if (v !== r!.lifeos) refuse(`LifeOS is now ${v ?? "missing"}, and the install was made on ${r!.lifeos}`, "LifeOS was updated over it: run `bun install.ts restore --force`, then install a matching lifeos8 folder");
  const changed = drifted(r!);
  if (changed.length) refuse(`${changed.length} installed file(s) changed since the last install or update: ${changed.join(", ")}`, "a LifeOS update or a hand edit; run `bun install.ts restore --force`, then `install`");
  const plan = build(loadPatches(), r!.names, (rel) => readMaybe(join(BACKUP, rel)) ?? (r!.added.includes(rel) ? undefined : readMaybe(join(ROOT, rel))), r!.ringsAdded, false);
  // A LifeOS file this copy patches and the older one did not: check it is stock, and back it up.
  const newlyPatched = plan.patched.filter((rel) => !r!.patched.includes(rel));
  const first = new Map(loadPatches().flatMap((p) => p.files).reverse().map((f) => [f.path, f] as const));
  for (const rel of newlyPatched) { const f = first.get(rel); const b = readMaybe(join(ROOT, rel)); if (f?.stockBlob && b && !isStock(b, f.stockBlob, r!.names)) refuse(`${rel} is not the stock LifeOS file`, "put the stock file back first; nothing was changed"); }
  const dropped = r!.added.filter((rel) => !plan.added.includes(rel));
  say(`From ${r!.pack} to ${PACK}.`);
  showPlan(plan, flags.dryRun ? "Would write" : "Writing");
  for (const rel of dropped) say(dim(`  remove ${rel}`));
  if (flags.dryRun) { say(green("Dry run: every check passed; nothing was changed.")); return; }

  stopJob();
  const pids = bridgePids();
  if (pids.length) refuse(`a texting bridge is still running outside launchd (pid ${pids.join(", ")})`, "stop it, then run update again; nothing was changed");
  for (const rel of newlyPatched) { mkdirSync(dirname(join(BACKUP, rel)), { recursive: true }); cpSync(join(ROOT, rel), join(BACKUP, rel), { preserveTimestamps: true }); }
  removeAdded(dropped);
  const hashes = writeFiles(plan);
  writeRecord({ ...r!, pack: PACK, updatedAt: new Date().toISOString(), patched: [...new Set([...r!.patched, ...plan.patched])], added: plan.added, skipped: plan.skipped, hashes });
  say(green(`Updated to ${PACK}.`));
  const started = startJob();
  say(started === "started" ? green("The bridge is starting again.") : yellow("The bridge was not started (no job, or the token or settings file is missing): see `bun install.ts status`."));
}

async function restore(flags: Flags): Promise<void> {
  const r = readRecord();
  if (!r) refuse(`nothing to restore (no record in ${tilde(STORE)})`, "it is not installed, or was restored already");
  const changed = drifted(r!);
  if (changed.length && !flags.force) refuse(`${changed.length} installed file(s) changed since install: ${changed.join(", ")}`, "restore --force puts the stock files back anyway, and that change is lost");
  const missing = r!.patched.filter((rel) => !existsSync(join(BACKUP, rel)));
  if (missing.length) refuse(`the backup is missing ${missing.join(", ")}`, `look in ${tilde(BACKUP)}; nothing was changed`);
  say(`${flags.dryRun ? "Would restore" : "Restoring"} stock LifeOS: ${r!.patched.length} files put back, ${r!.added.length} removed${r!.ringsAdded ? ` (with the ${RINGS} folder)` : ""}${r!.plist === "ours" ? `, the launchd job ${tilde(PLIST)} removed` : ""}.`);
  if (flags.dryRun) { say(green("Dry run: nothing was changed.")); return; }

  stopJob();
  const pids = bridgePids();
  if (pids.length) refuse(`a texting bridge is still running outside launchd (pid ${pids.join(", ")})`, "stop it, then run restore again; nothing was changed");
  if (r!.plist === "ours") rmSync(PLIST, { force: true });
  for (const rel of r!.patched) cpSync(join(BACKUP, rel), join(ROOT, rel), { preserveTimestamps: true });
  removeAdded(r!.added);
  if (r!.sessionsMoved && existsSync(join(BACKUP, "state", "sessions.json"))) cpSync(join(BACKUP, "state", "sessions.json"), join(STATE_DIR, "sessions.json"), { preserveTimestamps: true });
  else rmSync(join(STATE_DIR, "sessions.json"), { force: true });
  const aside = `${STORE}.restored-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  renameSync(STORE, aside);
  say(green(`Restored stock LifeOS ${r!.lifeos}. The old backup is kept in ${tilde(aside)}; delete it when you like.`));
  say(dim(`Your bridge settings, logs and conversations in ${tilde(STATE_DIR)} were left in place.`));
  if (r!.plist === "existing") say(yellow(`The ${LABEL} job that was there before is stopped; start it again with launchctl bootstrap gui/$(id -u) ${tilde(PLIST)}`));
}

function status(): void {
  const r = readRecord();
  const row = (k: string, v: string) => say(`  ${k.padEnd(20)} ${v}`);
  say(bold(`Telegram for LifeOS 8: this folder is ${PACK}`));
  row("LifeOS", lifeosVersion() ?? red("not found"));
  if (!r) row("installed", "no");
  else {
    row("installed", `${r.pack} (${r.installedAt.slice(0, 10)}${r.updatedAt ? `, updated ${r.updatedAt.slice(0, 10)}` : ""})`);
    row("files", `${r.patched.length} patched, ${r.added.length} added${r.ringsAdded ? ` (${RINGS} added)` : ""}`);
    const changed = drifted(r);
    row("changed since", changed.length ? red(`${changed.length}: ${changed.join(", ")}`) : green("none"));
    row("names", `${r.names.da} / ${r.names.principal}`);
    row("backup", tilde(BACKUP));
  }
  row("launchd job", existsSync(PLIST) ? `${tilde(PLIST)} (${r?.plist === "ours" ? "written by install" : "not written by install"}), ${jobLoaded() ? green("loaded") : yellow("not loaded")}` : "none");
  const pids = bridgePids();
  row("bridge", pids.length ? green(`running (pid ${pids.join(", ")})`) : yellow("not running"));
  row("bot token", tokenPresent() ? green("present in .env") : yellow("missing (LIFEOS_RELAY_TELEGRAM_BOT_TOKEN in ~/.claude/.env)"));
  row("settings file", configPresent() ? green("present") : yellow(`missing (${tilde(join(STATE_DIR, "bridge-config.json"))})`));
}

// ── entry ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd) { usage(); return 0; }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") { usage(); return 0; }
  if (!(cmd in COMMANDS)) {
    console.error(`Unknown command "${cmd}". Did you mean "${closest(cmd, Object.keys(COMMANDS))}"?`);
    console.error("Run `bun install.ts --help` for the list.");
    return 2;
  }
  if (rest.includes("--help") || rest.includes("-h")) { say(COMMANDS[cmd].help); return 0; }
  const flags: Flags = { dryRun: false, force: false, noLaunchd: false };
  const known = { install: ["--dry-run", "--da-name", "--principal-name", "--no-launchd"], update: ["--dry-run"], restore: ["--dry-run", "--force"], status: [] as string[] }[cmd as keyof typeof COMMANDS]!;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!known.includes(a)) { console.error(`Unknown option "${a}" for ${cmd}. Run \`bun install.ts ${cmd} --help\`.`); return 2; }
    if (a === "--dry-run") flags.dryRun = true;
    else if (a === "--force") flags.force = true;
    else if (a === "--no-launchd") flags.noLaunchd = true;
    else if (a === "--da-name" || a === "--principal-name") {
      const v = rest[++i];
      if (!v || v.startsWith("--")) { console.error(`${a} needs a value.`); return 2; }
      if (a === "--da-name") flags.daName = v; else flags.principalName = v;
    }
  }
  try {
    if (cmd === "install") await install(flags);
    else if (cmd === "update") await update(flags);
    else if (cmd === "restore") await restore(flags);
    else status();
    return 0;
  } catch (e) {
    if (e instanceof Refusal) { console.error(red(`Stopped: ${e.why}.`)); console.error(`What to do: ${e.fix}`); return 1; }
    throw e;
  }
}

process.exit(await main(process.argv.slice(2)));
