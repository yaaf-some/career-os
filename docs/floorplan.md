# Floorplan: a map of this codebase

**Floorplan** is an open-source tool ([haydenschmitty/floorplan](https://github.com/haydenschmitty/floorplan), MIT) that reads a codebase and draws an interactive, plain-English map of it: every part, file and endpoint gets a short name and a one-line description, and the connections between them (imports, and web requests from the frontend to the backend) are drawn. It runs as a Claude Code or Codex skill.

We use it to learn this project: what the parts are, how the web app reaches the API, and where a change would land. The map is for reading, not a source of truth. The docs in `docs/` and the code still win.

## Setup: the submodule

The tool is vendored as a git submodule at `tools/floorplan`, pinned to `94f81b463b7617e06d873ac71323ce71644c8399` (tag `floorplan--v0.11.0`).

```bash
git submodule update --init tools/floorplan   # first time, or after a fresh clone
scripts/floorplan.sh check                    # confirms the pinned commit
```

A fresh clone (`git clone`) leaves `tools/floorplan` empty until you run the first command. `git clone --recurse-submodules` does it in one step.

## Making the map

The map is made by an AI agent, not by the scripts alone. Use Claude Code, opened at the repo root:

1. Start Claude Code in the repo (`claude` in a terminal, or the Code tab of the desktop app).
2. Install the plugin from upstream, once (see the [upstream install notes](https://github.com/haydenschmitty/floorplan#install)):
   ```bash
   claude plugin marketplace add haydenschmitty/floorplan
   claude plugin install floorplan@floorplan
   ```
3. Ask: `Make me a floorplan of this app.` (or `/floorplan:floorplan`).

The agent runs the scripts in `tools/floorplan/skills/floorplan/scripts/`, writes its names into `floorplan/`, and opens the map.

## Refreshing the map

After a block of work, ask: `Update the floorplan.` Only what changed is re-read.

## Scripts that need no model

These run locally, cost nothing, and send nothing anywhere:

```bash
scripts/floorplan.sh check    # submodule at the pinned commit?
scripts/floorplan.sh status   # is there a map yet?
scripts/floorplan.sh scan     # re-scan the repo (writes floorplan/.cache)
```

`scan` alone doesn't make a map. Building one needs the agent step above.

## Where the output lives

Everything goes into `floorplan/` at the repo root. That folder ignores itself through its own `.gitignore`, so nothing shows up in `git status`. **Do not commit it**: `floorplan/graph.json` holds this machine's folder path and the git remotes, and the cards hold names and descriptions of the code.

## How to open it

- Easiest: double-click `floorplan/index.html`. Everything works except the Ask bar.
- With the Ask bar: `node floorplan/serve.mjs`, then open http://127.0.0.1:4378 (or the next free port). It listens on `127.0.0.1` only.
- Stop the server: `node floorplan/serve.mjs --stop`. It also stops two hours after the last tab closes.

To share a copy with someone (no paths, no remotes, no Ask bar), use the map's **Export** button, or `node floorplan/serve.mjs --export`.

## Cost and privacy

**Scripts (`scan`, `status`, `build`, `refresh`):** local Node.js, no dependencies, no network, no model, no API credits.

**Making or updating the map (the agent step):** the agent reads the repo's files to name and describe them. That means **repo code is sent to Anthropic (Claude) under the account the agent is signed in with**, the same as any Claude Code session on this repo. It uses that account's usage (a subscription plan, or API billing if the account is set up that way). It is not a separate paid service, but it is not free and it is not local. Do not run it on a repo that holds material you would not give Claude.

**The map itself:** a local file. The page loads nothing from the internet. The only outbound request Floorplan makes is an opt-in waitlist form, which you would have to fill in yourself.

**The Ask bar:** each question runs Claude Code on your machine, read-only, and Claude may read the files it needs. That also goes to Anthropic under your account.

Upstream details: [Privacy and security](https://github.com/haydenschmitty/floorplan/blob/94f81b463b7617e06d873ac71323ce71644c8399/docs/privacy-and-security.md), [Is it safe to install?](https://github.com/haydenschmitty/floorplan/blob/94f81b463b7617e06d873ac71323ce71644c8399/docs/is-it-safe.md).

## Repo rules that apply

- Floorplan output stays out of git (see above). Don't add it to `docs/`.
- Don't paste a real email, phone number, tailnet name or secret into a description or a note. The repo rule is in `AGENTS.md` (rule 1).
- The submodule adds only a pointer to upstream. Nothing in CI reads `tools/`, and the CI checkout doesn't fetch submodules, which is fine.

## Gotchas

- If `scripts/floorplan.sh check` says the commit differs from the pin, run `git submodule update tools/floorplan`. Moving the pin is a repo change: check out the new commit inside `tools/floorplan`, then `git add tools/floorplan` and commit it in a PR.
- The upstream test fixtures contain fake secrets, so running `gitleaks dir tools/floorplan` will report two findings. CI's gitleaks scans git history and doesn't look inside submodules, so CI is unaffected. Don't add `tools/` to a directory scan without an allowlist.
- Codex is supported upstream, but this repo's setup is Claude Code. The Ask bar uses whichever CLI is installed (`claude` was found at `~/.local/bin/claude`; `codex` was not).
