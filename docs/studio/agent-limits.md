# Agent limits, per tool

The same hard limits, written once for each agent because each reads a different file. The rules themselves are in [OPERATING-MODEL.md](OPERATING-MODEL.md#hard-limits). The test for adding a limit: if an agent gets this wrong once, can it be taken back? If not, block it here, and make CI or the `main` ruleset block it too.

| Agent | Reads from the repo | Needs the owner's machine settings | Enforced again by |
|-------|--------------------|------------------------------------|-------------------|
| Claude Code (Mac, Claude Code cloud) | `.claude/settings.json` deny rules, `.claude/hooks/` | Sandbox (below) | CI Gate, CODEOWNERS, `main` ruleset |
| Duet cloud threads | Nothing from `.claude/` | No | CI Gate, CODEOWNERS, `main` ruleset, the thread's own platform rules |
| Codex | `.codex/config.toml`, `.codex/rules/waterline.rules`, once the project is trusted | Trust the project once | Same |
| Antigravity | `AGENTS.md`, `GEMINI.md`, `.agents/hooks.json` | Permissions (below) | Same |

None of the blocks below is switched on by this repo. Each is the owner's choice for his own machine.

## Claude Code: sandbox (owner's `~/.claude/settings.json`)

Deny rules stop named commands; a sandbox stops what a command can touch, including ones nobody thought to deny. It belongs in the user settings file, not the repo, because a repo's settings can loosen a sandbox and the repo is written by agents. Suggested block, to merge into the existing file:

```json
{
  "sandbox": {
    "enabled": true,
    "autoAllowBashIfSandboxed": false,
    "allowUnsandboxedCommands": false,
    "failIfUnavailable": true,
    "network": {
      "allowedDomains": [
        "github.com", "api.github.com", "objects.githubusercontent.com",
        "registry.npmjs.org", "playwright.azureedge.net", "cdn.playwright.dev"
      ]
    }
  }
}
```

Effect: commands run inside the checkout with no other network access, so a prompt hidden in a web page can't send files anywhere. Cost: tools that need other hosts (Blender add-ons, image tools, Cloudflare reads through `cf`) ask first. Try it for one day of Mac work before keeping it.

## Codex: trust the project once

Codex reads `.codex/` only for a trusted project. Run `codex` once in the checkout and accept the trust prompt. Then `codex execpolicy check --pretty --rules .codex/rules/waterline.rules -- git push -f` should print `forbidden`.

## Antigravity: permissions (owner's `~/.gemini/antigravity-cli/settings.json`)

Antigravity keeps permissions only in its global settings; there is no per-repo file. Deny wins over ask and allow. Suggested block:

```json
{
  "agentMode": "auto",
  "enableTerminalSandbox": true,
  "toolPermission": "proceed-in-sandbox",
  "permissions": {
    "deny": [
      "command(git push --force)", "command(git push -f)", "command(git push origin main)",
      "command(git reset --hard)", "command(git clean)", "command(git checkout --)",
      "command(git restore)", "command(git stash drop)", "command(gh pr merge)",
      "command(gh secret)", "command(cf deploy)", "command(npx wrangler deploy)",
      "command(rm -rf)"
    ],
    "ask": [],
    "allow": []
  }
}
```

Antigravity is the second-opinion pool (research and design questions), so it rarely needs more than read access. The `command(...)` form is from Antigravity's settings docs as of December 2026; check a denied command once after pasting.

## Duet cloud threads

They start from `main`, so merged changes to `scripts/check.sh` and the skills reach them; the `.claude/` deny rules and hooks don't. Their limits come from the platform, from the coordinator's brief, and from what GitHub enforces on every PR: CI Gate (including `scripts/check.sh`), CODEOWNERS review on the paths in `.github/CODEOWNERS`, and resolved review threads.
