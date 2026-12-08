# Prompt files (local AI)

One folder per AI task. Each folder holds:

- `v<N>.md`: the system prompt, with front matter (`version`, `think`, `temperature`, `num_predict`).
- `v<N>.<model-family>.md` (optional): an override for one model family, e.g. `v1.gemma4.md`. Its front matter adds `family`.
- `schema.json`: the JSON schema sent as Ollama's `format`. `reasoning` is always the first property.
- `schema.v<N>.json` (optional): the schema for version N when it differs from `schema.json`, e.g. `jd-extract/schema.v2.json`. `ai/prompts.rs` names the schema each version uses.
- Optional front matter `seed: <n>` fixes Ollama's seed for that version (`jd-extract/v2` sets 42).

Rules:

- Never edit a released version in place. Copy it to `v<N+1>.md` and change the copy. The audit log records `task/vN` (plus the family for an override).
- Files are compiled into the binary (`include_str!` in `src/ai/prompts.rs`), so a new file must also be listed there.
- The user message (the posting, the facts) is assembled in Rust. Untrusted text always sits inside its delimiter block.
