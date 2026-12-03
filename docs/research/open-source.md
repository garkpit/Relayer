# What was borrowed and what was written

Before writing any piece of plumbing, existing open-source packages were looked at. This is the result,
checked on 2026-12-03 against the npm registry. "Weekly" is npm downloads in the last week.

| Need | Candidate | Licence | Latest release | Weekly | Verdict |
|------|-----------|---------|----------------|--------|---------|
| Talk to Telegram (listen, send, typing) | [grammY](https://grammy.dev) 1.48.0 | MIT | 2026-11-22 | 4.5 million | **Used.** The library LifeOS's own Telegram module used. Handles long-polling, stopping cleanly and Telegram's error cases. |
| Talk to Telegram | Telegraf 4.16.3 | MIT | 2024-02-29 | 0.3 million | Not used. No release in over two years. |
| Check `relay.json` and the settings file | [Zod](https://zod.dev) 4.6.7 | MIT | 2026-10-12 | 435 million | **Used.** One schema gives the checker, the error messages and the published JSON Schema. |
| Commands, queries, locking, audit trail | [@garkpit/mediator](https://github.com/garkpit/GarkpitMediator) 0.2.0 | MIT | 2026-12-02 | (copied in, not on npm) | **Used**, as a copied export with no dependencies. |
| Read command-line flags | `parseArgs` from `node:util` | built in | n/a | n/a | **Used.** Built into Bun and Node. |
| Command-line framework | citty 0.2.2 | MIT | 2026-04-01 | 45 million | Not used. The help, the "did you mean" suggestions and `docs/cli.md` all come from one small table of our own; citty would not replace that table. Worth another look if the command grows sub-commands. |
| Run the assistant | The `claude` command the person already has | n/a | n/a | n/a | **Used**, by starting it. This is how LifeOS version 8's own iMessage bridge does it. |
| Run the assistant | @anthropic-ai/claude-agent-sdk 0.3.335 | Anthropic's own terms, not an open-source licence | 2026-12-02 | 20 million | Not used. It would add a dependency under different terms to do what starting the command already does. |
| Suggest the closest command for a typo | leven, fastest-levenshtein | MIT | | | Not used. The usual slip is two swapped letters ("strat"), which those count as two edits; ours is fifteen lines and counts it as one. |
| Only one listener at a time | proper-lockfile | MIT | | | Not used. `relayer doctor` and `relayer pair` need to know *which process* is listening, which a file holding the process number gives directly. |
| The macOS background-job file | plist | MIT | | | Not used. The file is one fixed template of about thirty lines. |
| Split a long reply for Telegram | none found that breaks at paragraph, then line, then word | | | | Written: twenty lines, tested. |

## Two things found along the way

- **LifeOS version 8's iMessage bridge may already be able to carry Telegram.** Its default provider is
  Photon's `spectrum-ts` package, and that package's lock file pulls in `@spectrum-ts/telegram`. That
  route needs a Photon account, which is the third-party service Relayer exists to avoid depending on,
  but it is worth saying to LifeOS's author when Relayer is proposed.
- **Anthropic publishes a Telegram plugin for Claude Code channels** (Apache-2.0). It feeds messages
  into a running Claude Code session, through a Claude Code feature called channels. It is the
  natural basis for a second way in to the assistant, beside the one-run-per-message driver.
