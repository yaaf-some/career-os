#!/usr/bin/env bash
# One-time (and safe to repeat) setup of Radicale CalDAV credentials inside the
# radicale_data volume (EVO-26).
#
#   docker compose -p career-os up -d radicale
#   scripts/radicale-init.sh
#
# Reads RADICALE_USERNAME and RADICALE_PASSWORD from the environment or .env,
# writes a bcrypt htpasswd entry to the radicale_auth volume (EVO-29; the app
# can also do this from the setup wizard) using Radicale's bundled Python bcrypt
# via stdin, and verifies an authenticated PROPFIND returns 207. Secrets and
# hashes are never printed.
set -euo pipefail

cd "$(dirname "$0")/.."

PROJECT="${CAREER_OS_COMPOSE_PROJECT:-career-os}"
DOCKER="${DOCKER:-docker}"
HTTP_HOST="127.0.0.1"
HTTP_PORT="5232"

# Read the key from .env unless it is already in the environment.
env_value() {
  local name="$1" value="${!1:-}"
  if [[ -z "$value" && -f .env ]]; then
    value="$(sed -n "s/^${name}=//p" .env | tail -n 1)"
  fi
  printf '%s' "$value"
}

username="$(env_value RADICALE_USERNAME)"
password="$(env_value RADICALE_PASSWORD)"

if [[ -z "$username" || ! "$username" =~ ^[A-Za-z0-9._@-]+$ ]]; then
  echo "RADICALE_USERNAME must be non-empty and contain only A-Za-z0-9._@-" >&2
  exit 1
fi
if [[ -z "$password" ]]; then
  echo "RADICALE_PASSWORD is not set (see .env.example)" >&2
  exit 1
fi

if [[ -z "$("$DOCKER" compose -p "$PROJECT" ps -q radicale)" ]]; then
  echo "radicale is not running in compose project $PROJECT" >&2
  exit 1
fi

# Radicale mounts the login folder read-only, so a one-off container with the
# same image writes it. The file is readable by Radicale and writable by the
# app (uid 65532). The password goes in by stdin, never in arguments or logs.
image="$("$DOCKER" compose -p "$PROJECT" config --images radicale | head -n 1)"
result="$(
  printf '%s' "$password" | "$DOCKER" run --rm -i --user 0:0 \
    -e RADICALE_INIT_USER="$username" \
    -v "${PROJECT}_radicale_auth:/auth" \
    --entrypoint /app/bin/python "$image" -c '
import bcrypt, os, sys

user = os.environ["RADICALE_INIT_USER"]
password = sys.stdin.read().encode("utf-8")
users_path = "/auth/users"
tmp_path = "/auth/.users.tmp"

existing_lines = []
already_matches = False
if os.path.exists(users_path):
    with open(users_path, "r", encoding="utf-8") as fh:
        for line in fh:
            stripped = line.rstrip("\r\n")
            if not stripped:
                continue
            name, sep, stored_hash = stripped.partition(":")
            if sep == ":" and name == user:
                try:
                    if bcrypt.checkpw(password, stored_hash.encode("ascii")):
                        already_matches = True
                except ValueError:
                    pass
                continue
            existing_lines.append(stripped)

if already_matches:
    os.chmod(users_path, 0o644)
    os.chown("/auth", 65532, 65532)
    os.chown(users_path, 65532, 65532)
    print("unchanged")
else:
    hashed = bcrypt.hashpw(password, bcrypt.gensalt()).decode("ascii")
    existing_lines.append(f"{user}:{hashed}")
    with open(tmp_path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(existing_lines) + "\n")
    os.chmod(tmp_path, 0o644)
    os.chown(tmp_path, 65532, 65532)
    os.chown("/auth", 65532, 65532)
    os.replace(tmp_path, users_path)
    print("updated")
'
)"

if [[ "$result" == "unchanged" ]]; then
  echo "users: $username already configured"
else
  echo "users: $username configured"
fi

# Verify authenticated CalDAV PROPFIND against the running Radicale container.
# A Radicale that was waiting for its first login needs a few seconds to start,
# so a refused connection is retried.
verify() {
  printf '%s' "$password" | "$DOCKER" compose -p "$PROJECT" exec -T \
    -e RADICALE_INIT_USER="$username" \
    -e RADICALE_HTTP_HOST="$HTTP_HOST" \
    -e RADICALE_HTTP_PORT="$HTTP_PORT" \
    radicale /app/bin/python -c '
import base64, http.client, os, sys

user = os.environ["RADICALE_INIT_USER"]
password = sys.stdin.read()
host = os.environ["RADICALE_HTTP_HOST"]
port = int(os.environ["RADICALE_HTTP_PORT"])
token = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")

conn = http.client.HTTPConnection(host, port, timeout=5)
conn.request(
    "PROPFIND",
    f"/{user}/",
    body="<?xml version=\"1.0\" encoding=\"utf-8\"?><propfind xmlns=\"DAV:\"><prop><resourcetype/></prop></propfind>",
    headers={
        "Authorization": f"Basic {token}",
        "Depth": "0",
        "Content-Type": "application/xml; charset=utf-8",
    },
)
resp = conn.getresponse()
resp.read()
print(resp.status)
'

}
status=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  status="$(verify 2>/dev/null || true)"
  [[ "$status" == "207" ]] && break
  sleep 2
done

if [[ "$status" != "207" ]]; then
  echo "radicale PROPFIND /${username}/ returned HTTP ${status} (expected 207)" >&2
  exit 1
fi
echo "verify: authenticated PROPFIND returned 207"
