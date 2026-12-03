# Where these files came from

This folder holds the Telegram bridge that LifeOS itself used to ship, copied here unchanged so the
Telegram Relay can be ported from it and so anyone can check what was borrowed. Nothing in this folder
is run or imported by Relayer. Do not edit these files.

LifeOS is Daniel Miessler's open-source AI harness for Claude Code. Up to version 7.1.1 its dashboard
server (Pulse) carried a Telegram module: a bot that received a message, checked the sender against an
allowlist, ran the assistant and sent the answer back. Upstream removed the module on 2026-07-15
(noted in the version 7.40.4 Pulse documentation), and version 8 does not have it.

| Field | Value |
|-------|-------|
| Upstream repository | https://github.com/danielmiessler/LifeOS (public, MIT) |
| Tag | `v7.1.1`, the last tag that contains the module (checked: `v7.28.3`, `v7.40.4` and `v8.761.0` do not) |
| Tag commit | `a4e8e7466c5e01af1fff865c6ad4258282fac63e` |
| Fetched | 2026-12-03, from `https://github.com/danielmiessler/LifeOS/archive/refs/tags/v7.1.1.tar.gz` |
| Tarball SHA-256 | `ebcc8f93edc76d5f413d04bc82a8c7a8753253c11731346087390a19424946bc` |
| Licence | MIT, Copyright (c) 2025 Daniel Miessler. The upstream `LICENSE` file is kept beside this note. |
| Local changes | None. |

## Files

| File here | Path in the upstream tag | SHA-256 |
|-----------|--------------------------|---------|
| `modules/telegram.ts` | `LifeOS/install/LIFEOS/PULSE/modules/telegram.ts` | `5dff9a92ecd731f4ba82e126a78e7d67b7f3c14c57fd9e8a8be902e50bc1f0db` |
| `lib/telegram-proposals.ts` | `LifeOS/install/LIFEOS/PULSE/lib/telegram-proposals.ts` | `695b3906656c82a27316185dc49ba90888ea3cba865aec81a0b96474a1379de6` |
| `lib/telegram-sessions.ts` | `LifeOS/install/LIFEOS/PULSE/lib/telegram-sessions.ts` | `073a14a675f565666b6118dfb48eda7ba6c031d27400ca475750d1d9d0bf3843` |
| `LICENSE` | `LICENSE` | `8d6cc5afd48157bca307e09dbb785e253e6202ccc048f64027bb6ed43bd599a2` |

The module imports other LifeOS files (session store, sanitiser, memory tools) that are not copied here;
it is kept as a reference to read, not as code that builds on its own.

## To check or refresh

```sh
curl -fsSL -o v7.1.1.tar.gz https://github.com/danielmiessler/LifeOS/archive/refs/tags/v7.1.1.tar.gz
shasum -a 256 v7.1.1.tar.gz
tar -xzf v7.1.1.tar.gz
shasum -a 256 LifeOS-7.1.1/LifeOS/install/LIFEOS/PULSE/modules/telegram.ts
```
