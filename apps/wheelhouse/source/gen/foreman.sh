#!/usr/bin/env bash
# Paint the foreman's hut interior through the Codex CLI, with the approved plates as style references.
set -u
cd "$(dirname "$0")"
P="${PLATES:-./plates}" # the approved plates (apps/wheelhouse/p)
mkdir -p out logs
timeout 600 codex exec --skip-git-repo-check --ephemeral -s workspace-write -C "$PWD" \
  -i "$P/bellwatch-inbound.webp" -i "$P/millhaven-yard.webp" -i out/hut.png - < prompts/foreman.txt > logs/foreman.log 2>&1
echo "foreman rc=$? $(ls -la out/foreman.png 2>&1 | tail -1)"
echo done > logs/foreman.done
