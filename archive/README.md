# Career OS working archive

The playable prototype is on `codex/waterline-light`. This branch preserves independent experiments and reference material. Do not apply these patches together. Some work later landed in other forms.

| Patch | Base commit | Contents |
| --- | --- | --- |
| bay-rock.patch | 23a1423 | Shoreline and hull contacts |
| ocean-lut.patch | 23a1423 | Early ocean and wake optimization |
| basalt.patch | 6a157de | First basalt and waterfront prototype |
| fishing.patch | c8840e8 | Stashed fishing interface changes |

To recover an experiment, save its patch outside the checkout, create a detached worktree at the indicated commit, then run `git apply --index /path/to/file.patch` inside it. The historical mail patches preserve older branch changes that may already exist under different commit IDs.

The research report, notes and original captures live in `reports/` and `research_notes/`. Approved art is in `docs/design/art-references/`. The design and architecture skills are on `codex/cross-agent-skills`.

The tooling directory holds inactive reference copies. The historical key cleanup script rotates credentials, deletes environments and triggers a deployment. Do not run it as a setup step. The model license is retained for provenance only.
