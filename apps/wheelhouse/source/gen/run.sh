#!/usr/bin/env bash
# Generate the missing stop plates through the Codex CLI, one at a time.
set -u
cd "$(dirname "$0")"
R="${PLATES:-./plates}"  # folder holding the approved plate references
mkdir -p out logs
for n in shed boiler drawer loft lamp; do
  [ -s "out/$n.png" ] && { echo "skip $n"; continue; }
  cat prompts/common.txt prompts/$n.txt > "logs/$n.prompt"
  timeout 540 codex exec --skip-git-repo-check --ephemeral -s workspace-write -C "$PWD" \
    -i out/hut.png -i "$R/bellwatch-inbound-820.webp" -i "$R/millhaven-yard-820.webp" - < "logs/$n.prompt" > "logs/$n.log" 2>&1
  echo "$n rc=$? $(ls -la out/$n.png 2>&1 | tail -1)"
done
echo all-done
