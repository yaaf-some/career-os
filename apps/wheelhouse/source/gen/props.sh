#!/usr/bin/env bash
# Generate the walk props through the Codex CLI, one at a time, with the approved plates as style references.
set -u
cd "$(dirname "$0")"
R="${PLATES:-./plates}"
mkdir -p out logs
for n in prop-crates prop-post prop-nets; do
  [ -s "out/$n.png" ] && { echo "skip $n"; continue; }
  cat prompts/props-common.txt prompts/$n.txt > "logs/$n.prompt"
  timeout 540 codex exec --skip-git-repo-check --ephemeral -s workspace-write -C "$PWD" \
    -i out/hut.png -i "$R/bellwatch-inbound.webp" -i "$R/millhaven-yard.webp" - < "logs/$n.prompt" > "logs/$n.log" 2>&1
  echo "$n rc=$? $(ls -la out/$n.png 2>&1 | tail -1)"
done
echo all-done > logs/props.done
