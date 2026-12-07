#!/usr/bin/env bash
# Public repo hygiene (AGENTS.md rule 1): fail if added lines carry personal data.
#
#   scripts/pii-scan.sh [base-ref]     # default: origin/main
#
# Scans lines this branch adds (committed, staged and unstaged) plus new
# untracked files, for: real-looking email addresses, tailnet host names that
# are not placeholders, and phone numbers. Owner-specific strings (your real
# address, tailnet name, device names) go in a private file OUTSIDE the repo,
# one fixed string per line:
#
#   ~/.career-os-ci/pii-denylist.txt        (override: CAREER_OS_PII_DENYLIST)
#
# Exit 0 = clean, 1 = findings (printed with the file and the matching text).
set -euo pipefail

BASE="${1:-origin/main}"
DENYLIST="${CAREER_OS_PII_DENYLIST:-$HOME/.career-os-ci/pii-denylist.txt}"

# Domains that may appear in emails: reserved example domains and bot addresses.
# Public job-board and service hosts the code uses as provider names (not personal data).
ALLOWED_EMAIL_DOMAINS='example\.(com|net|org)|[a-z0-9.-]*\.invalid|localhost|users\.noreply\.github\.com|noreply\.github\.com|anthropic\.com|github\.com|household\.invalid|linkedin\.com|greenhouse\.io|jobs\.lever\.co'

added_lines() {
  # "file<TAB>line" for every added line vs base, then every line of new files.
  git diff -U0 --no-color "$BASE" -- . ':(exclude)package-lock.json' ':(exclude)Cargo.lock' \
    | awk '
        /^\+\+\+ b\// { file = substr($0, 7); next }
        /^\+\+\+ /    { file = ""; next }
        /^\+/ && file != "" { print file "\t" substr($0, 2) }
      '
  git ls-files --others --exclude-standard | while IFS= read -r f; do
    case "$f" in package-lock.json | */package-lock.json | Cargo.lock) continue ;; esac
    [ -f "$f" ] || continue
    # A non-text untracked file (results.sarif, an image) must not abort the scan.
    file -b --mime "$f" 2>/dev/null | grep -q '^text/' || continue
    awk -v f="$f" '{ print f "\t" $0 }' "$f"
  done
}

findings=0
report() { printf 'pii-scan: %s\n' "$1" >&2; findings=1; }

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
added_lines >"$tmp"

while IFS=$'\t' read -r file line; do
  # Emails.
  while IFS= read -r email; do
    [ -z "$email" ] && continue
    domain="${email#*@}"
    if ! printf '%s' "$domain" | grep -Eiq "^(${ALLOWED_EMAIL_DOMAINS})$"; then
      report "$file: email-looking text '$email'"
    fi
  done < <(printf '%s\n' "$line" | grep -Eio '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}' || true)
  # Tailnet names that are not placeholders (your-..., example...).
  while IFS= read -r host; do
    [ -z "$host" ] && continue
    case "$host" in your-* | example* | *.example.ts.net | *your-tailnet*) ;; *) report "$file: tailnet name '$host'" ;; esac
  done < <(printf '%s\n' "$line" | grep -Eio '[a-z0-9.-]+\.ts\.net' || true)
  # Phone numbers (NANP or international). Area code 555 is unassigned (test fiction), so it is skipped.
  if printf '%s\n' "$line" | grep -Eq '(^|[^0-9.])(\+[0-9]{1,3}[ -]?)?\(?[0-9]{3}\)?[ .-][0-9]{3}[ .-][0-9]{4}([^0-9]|$)' \
     && ! printf '%s\n' "$line" | grep -Eq '(^|[^0-9])(\+1[ -]?)?\(?555\)?[ .-]'; then
    report "$file: phone-number-looking text"
  fi
done <"$tmp"

if [ -f "$DENYLIST" ]; then
  while IFS= read -r needle; do
    [ -z "$needle" ] && continue
    case "$needle" in \#*) continue ;; esac
    if hit="$(cut -f2- "$tmp" | grep -iFn -- "$needle" | head -1)" && [ -n "$hit" ]; then
      report "private deny-list entry found in added text (line ${hit%%:*})"
    fi
  done <"$DENYLIST"
fi

exit "$findings"
