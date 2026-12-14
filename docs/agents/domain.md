# Domain Docs

How the engineering skills should consume this repo's domain documentation. Layout: single-context.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/adr/`**: the ADRs that touch the area you are about to work in.

If a file does not exist, proceed silently. `/domain-modeling` creates `GLOSSARY.md` when terms are actually resolved.

The `CONTEXT.md` files are not glossaries: they route work to the right docs (`AGENTS.md`, Context Routing).

## Use the glossary's vocabulary

When your output names a domain concept (issue title, refactor proposal, hypothesis, test name), use the term as `GLOSSARY.md` defines it. If the concept is missing, either you are inventing language the project does not use, or there is a gap to note for `/domain-modeling`.

## Flag ADR conflicts

If your output contradicts an existing ADR, say so instead of silently overriding it:

> _Contradicts ADR-0NN (title), but worth reopening because…_
