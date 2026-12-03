# @garkpit/mediator

## Slice generator and command-line guide (no library change)

- `generator/`: a script that writes one new Command or Query slice, or the five usual operations on one
  kind of thing (create, get, list, update, delete) with tests. `bun run slice help`. Its output is kept
  as `examples/tasks` and checked on every run of `bun run check`.
- Two new guides: command-line tools and background services, and generating slices.
- `examples/notes` gains a command-line door beside its HTTP, chat and MCP doors.
- `src/` is unchanged from 0.2.0.

## Documentation, example and site (no library change)

- Nine guides in `docs/`, with every TypeScript sample compiled against `src/` by `bun run check`.
- `examples/notes`: a runnable app with four features, an HTTP door, a chat-assistant door and an MCP door.
- `llms.txt`, `llms-full.txt`, an `AGENTS.md` snippet for projects that use the library, and a cheat sheet.
- A static documentation site, built with `bun run site`.
- `src/` is unchanged from 0.2.0.

## 0.2.0

First release in its own repository. Earlier versions lived inside another project's monorepo, so the
history starts here.

- `RequestContext.secrets` lists values an audit row must never contain; `AuditBehavior` replaces them
  with `[REDACTED]` in the details (any key, any depth) and in the error message. Absent, nothing changes.
