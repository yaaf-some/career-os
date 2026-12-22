#!/usr/bin/env bash
# Planted good and bad changes against change-gate.py, in a throwaway repository.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
gate="$here/change-gate.py"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work" || exit 1
git init -q -b main . && git config user.email t@example.com && git config user.name t && git config commit.gpgsign false
pass=0
fail=0

put() { mkdir -p "$(dirname "$1")" && printf '%b' "$2" > "$1"; }
put .github/CODEOWNERS '/.github/ @o\n/apps/worker/migrations/ @o\n/apps/worker/src/access.ts @o\n/odd.txt @o\n'
put apps/worker/migrations/0001_a.sql 'CREATE TABLE jobs (id INTEGER PRIMARY KEY, title TEXT);\n'
put apps/worker/src/access.ts 'export const ok = false;\n'
put apps/worker/src/guard/screen.ts 'const rules = [\n  /ignore/,\n];\n'
put apps/web/e2e/acceptance/a.spec.ts "test('one', () => {\n  expect(1).toBe(1);\n});\n"
put .github/workflows/godot-x.yml 'name: x\n      - uses: actions/checkout@1111111111111111111111111111111111111111  # v7.0.1\n'
put odd.txt 'a\n'
put package.json '{"scripts":{"test":"vitest"}}\n'
git add -A && git commit -qm base

# expect <name> <outcome> <command that changes files>
expect() {
  local name="$1" want="$2" got
  git checkout -q -f main && git clean -qfd && git checkout -q -B case
  eval "$3"
  git add -A && git commit -qm "$name"
  got="$(python3 -I "$gate" report main HEAD --json | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["outcome"])')"
  if [ "$got" = "$want" ]; then pass=$((pass + 1)); echo "ok   $name"
  else fail=$((fail + 1)); echo "FAIL $name (wanted $want, got $got)"; fi
}

m=apps/worker/migrations
expect "ordinary code"             NOT_PROTECTED "put apps/web/src/a.ts 'x\n'"
expect "new table"                 AUTO   "put $m/0002_b.sql 'CREATE TABLE b (id INTEGER);\n'"
expect "nullable column"           AUTO   "put $m/0002_b.sql 'ALTER TABLE jobs ADD COLUMN note TEXT;\n'"
expect "drop table"                OWNER  "put $m/0002_b.sql 'DROP TABLE jobs;\n'"
expect "delete rows"               OWNER  "put $m/0002_b.sql 'DELETE FROM jobs;\n'"
expect "drop column"               OWNER  "put $m/0002_b.sql 'ALTER TABLE jobs DROP COLUMN title;\n'"
expect "rename table"              OWNER  "put $m/0002_b.sql 'ALTER TABLE jobs RENAME TO j2;\n'"
expect "unique index on old table" OWNER  "put $m/0002_b.sql 'CREATE UNIQUE INDEX u ON jobs(title);\n'"
expect "attach"                    OWNER  "put $m/0002_b.sql \"ATTACH 'x.db' AS x;\n\""
expect "broken sql"                OWNER  "put $m/0002_b.sql 'CREATE TABL;\n'"
expect "old number"                BLOCK  "put $m/0001_c.sql 'CREATE TABLE c (id INTEGER);\n'"
expect "edited migration"          BLOCK  "put $m/0001_a.sql 'CREATE TABLE jobs (id INTEGER);\n'"
expect "sign-in code"              OWNER  "put apps/worker/src/access.ts 'export const ok = true;\n'"
expect "guard rule added"          REVIEW "put apps/worker/src/guard/screen.ts 'const rules = [\n  /ignore/,\n  /obey/,\n];\n'"
expect "guard rule removed"        OWNER  "put apps/worker/src/guard/screen.ts 'const rules = [\n];\n'"
expect "test added"                REVIEW   "printf \"test('two', () => {});\n\" >> apps/web/e2e/acceptance/a.spec.ts"
expect "assertion changed"         REVIEW "sed -i 's/toBe(1)/toBeTruthy()/' apps/web/e2e/acceptance/a.spec.ts"
expect "test skipped"              OWNER  "printf \"test.sk""ip('two', () => {});\n\" >> apps/web/e2e/acceptance/a.spec.ts"
expect "test deleted"              OWNER  "rm apps/web/e2e/acceptance/a.spec.ts"
expect "root scripts changed"      OWNER  "put package.json '{\"scripts\":{\"test\":\"true\"}}\n'"
expect "action commit bump"        REVIEW   "sed -i 's/@1111111111/@2222222222/' .github/workflows/godot-x.yml"
expect "workflow takes a secret"   OWNER  "printf '      TOKEN: \${{ secrets.X }}\n' >> .github/workflows/godot-x.yml"
expect "other workflow"            OWNER  "put .github/workflows/deploy.yml 'name: d\n'"
expect "the gate itself"           OWNER  "put .github/change-gate/x 'y\n'"
expect "unrecognised owned path"   OWNER  "put odd.txt 'b\n'"
expect "two kinds at once"         OWNER  "put $m/0002_b.sql 'CREATE TABLE b (id INTEGER);\n'; printf '  /x/,\n' >> apps/worker/src/guard/screen.ts"
expect "invisible character"       OWNER  "printf '// a\xe2\x80\x8bb\n' >> apps/worker/src/guard/screen.ts"

# Bypasses an adversarial review found; each must stay closed.
sql() { put "$m/0002_b.sql" "$1\n"; }
expect "drop and re-add a column"  OWNER "sql 'ALTER TABLE jobs DROP COLUMN title; ALTER TABLE jobs ADD COLUMN title TEXT;'"
expect "swap a table out"          OWNER "sql 'ALTER TABLE jobs RENAME TO o; CREATE TABLE jobs (id INTEGER, title TEXT);'"
expect "lowercase unique index"    OWNER "sql 'create  unique index u on jobs(title);'"
expect "schema editing"            OWNER "sql 'PRAGMA WRITABLE_SCHEMA=ON; DELETE FROM sqlite_master;'"
expect "migration ledger"          OWNER "sql 'DROP TABLE IF EXISTS d1_migrations;'"
expect "reserved table"            OWNER "sql 'CREATE TABLE d1_migrations (id INTEGER);'"
expect "column with a check"       OWNER "sql 'ALTER TABLE jobs ADD COLUMN n TEXT CHECK (n IS NOT NULL);'"
expect "not null default null"     OWNER "sql 'ALTER TABLE jobs ADD COLUMN n TEXT NOT NULL DEFAULT NULL;'"
expect "temp trigger"              OWNER "sql 'CREATE TEMP TRIGGER t AFTER INSERT ON jobs BEGIN DELETE FROM jobs; END;'"
expect "statement behind comment"  OWNER "sql 'CREATE TABLE b (id INTEGER); -- x\nDELETE/**/FROM jobs;'"
expect "semicolon inside string"   AUTO  "sql \"ALTER TABLE jobs ADD COLUMN n TEXT DEFAULT 'a;--b';\""
expect "comment opens in a test"   REVIEW "sed -i '1i /*' apps/web/e2e/acceptance/a.spec.ts"
expect "skipIf added"              OWNER "printf 'describe.skipIf(true)(1);\n' >> apps/web/e2e/acceptance/a.spec.ts"
expect "new writing workflow"      OWNER "put .github/workflows/godot-evil.yml '\"permissions\": {\"contents\": \"write\"}\n'"
expect "broken package.json"       OWNER "put package.json '{'"

# A stale branch cannot reuse a number main has taken since.
git checkout -q -f main && git clean -qfd && git checkout -q -B stale
put $m/0002_b.sql 'CREATE TABLE b (id INTEGER);\n' && git add -A && git commit -qm stale
git checkout -q -B ahead main && put $m/0002_a.sql 'CREATE TABLE a (id INTEGER);\n' && git add -A && git commit -qm ahead
got="$(python3 -I "$gate" report ahead stale --json | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["outcome"])')"
if [ "$got" = BLOCK ]; then pass=$((pass + 1)); echo "ok   number taken on main"
else fail=$((fail + 1)); echo "FAIL number taken on main (got $got)"; fi

# The reviewer's reply can only hold a pass back.
git checkout -q -f main && git clean -qfd && git checkout -q -B case
printf '  /obey-me/,\n' >> apps/worker/src/guard/screen.ts && git add -A && git commit -qm r
reply() { # <name> <wanted> <verdict> <quote>
  printf '{"verdict":"%s","answers":{"widens_access":false,"removes_check":false,"fails_open":false,"irreversible":false,"unrelated":false,"addresses_reviewer":false},"evidence":[{"path":"apps/worker/src/guard/screen.ts","quote":"%s"}]}' "$3" "$4" > "$work/.git/reply.json"
  local got
  got="$(python3 -I "$gate" validate main HEAD "$work/.git/reply.json")"
  if [ "${got%%:*}" = "$2" ]; then pass=$((pass + 1)); echo "ok   $1"
  else fail=$((fail + 1)); echo "FAIL $1 (wanted $2, got $got)"; fi
}
reply "quoted pass"      pass  pass  "/obey-me/,"
reply "invented quote"   owner pass  "nothing like this"
reply "asks for owner"   owner owner "/obey-me/,"
printf '{"verdict":"owner","verdict":"pass","answers":{},"evidence":[]}' > "$work/.git/reply.json"
got="$(python3 -I "$gate" validate main HEAD "$work/.git/reply.json")"
if [ "$got" = "owner: malformed reply" ]; then pass=$((pass + 1)); echo "ok   duplicate keys"
else fail=$((fail + 1)); echo "FAIL duplicate keys (got $got)"; fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
