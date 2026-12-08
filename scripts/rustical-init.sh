#!/usr/bin/env bash
# Set up (or rotate) the calendar server login (RustiCal CalDAV). Safe to repeat.
#
#   docker compose -p career-os up -d rustical app
#   scripts/rustical-init.sh
#
# Makes a RustiCal user (no password: it signs in with an app token only),
# replaces its Career OS token with a new one, hands the user name and token to
# the app on stdin (`career-os-api --set-caldav`, sealed in the app's database),
# and checks that the login works. The token is never printed or put on a
# command line. Calendar user name: CALDAV_USER (default career_os). Public
# https address phones use: CALDAV_PUBLIC_URL (optional; the profile download
# can work it out from the address you open it on).
set -euo pipefail

cd "$(dirname "$0")/.."

PROJECT="${CAREER_OS_COMPOSE_PROJECT:-career-os}"
DOCKER="${DOCKER:-docker}"
HOST_PORT="${RADICALE_HOST_PORT:-5232}"
TOKEN_NAME="career-os-app"
RUSTICAL=/usr/local/bin/rustical

# Read a key from .env unless it is already in the environment.
env_value() {
  local name="$1" value="${!1:-}"
  if [[ -z "$value" && -f .env ]]; then
    value="$(sed -n "s/^${name}=//p" .env | tail -n 1)"
  fi
  printf '%s' "$value"
}

username="${CALDAV_USER:-career_os}"
public_url="${CALDAV_PUBLIC_URL:-$(env_value RADICALE_PUBLIC_URL)}"
# Same characters the app accepts, and nothing RustiCal forbids (: and $).
if [[ ! "$username" =~ ^[A-Za-z0-9._@-]{1,64}$ ]]; then
  echo "CALDAV_USER must be 1-64 characters from A-Za-z0-9._@-" >&2
  exit 1
fi
if [[ -n "$public_url" && ! "$public_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ]]; then
  echo "CALDAV_PUBLIC_URL must look like https://your-mac-mini.your-tailnet.ts.net:5232" >&2
  exit 1
fi

compose() { "$DOCKER" compose -p "$PROJECT" "$@"; }

for service in rustical app; do
  if [[ -z "$(compose ps -q "$service")" ]]; then
    echo "$service is not running in compose project $PROJECT (docker compose -p $PROJECT up -d $service)" >&2
    exit 1
  fi
done

# 1. The user. No password: only app tokens can sign in.
if compose exec -T rustical "$RUSTICAL" principals list | grep -q "^${username} "; then
  echo "user: $username already exists"
else
  compose exec -T rustical "$RUSTICAL" principals create "$username" --name "Career OS" >/dev/null
  echo "user: $username created"
fi

# 2. Replace our token. Removing the old one first leaves the app with a dead
# token for a few seconds; its next sync simply uses the new one.
old_ids="$(compose exec -T rustical "$RUSTICAL" principals app-token list "$username" \
  | sed -n "s/^\\([^ ]*\\) - ${TOKEN_NAME}\$/\\1/p")"
for id in $old_ids; do
  compose exec -T rustical "$RUSTICAL" principals app-token remove "$username" "$id" >/dev/null
done
token="$(compose exec -T rustical "$RUSTICAL" principals app-token create "$username" --name "$TOKEN_NAME" | tail -n 1 | tr -d '\r\n')"
if [[ ! "$token" =~ ^[A-Za-z0-9_-]{16,200}$ ]]; then
  echo "RustiCal did not return a token" >&2
  exit 1
fi

# 3. Hand it to the app. Stdin only: nothing shows in a process list.
printf '%s\n%s\n%s\n' "$username" "$token" "$public_url" \
  | compose exec -T app /app/career-os-api --set-caldav

# 4. Check the login from this Mac (curl reads the credentials from stdin).
status="$(printf 'user = "%s:%s"\n' "$username" "$token" \
  | curl -s -o /dev/null -w '%{http_code}' -K - -X PROPFIND -H 'Depth: 0' \
      "http://127.0.0.1:${HOST_PORT}/caldav/principal/${username}/" || true)"
if [[ "$status" != "207" ]]; then
  echo "verify failed: authenticated PROPFIND returned HTTP ${status:-none} (expected 207)" >&2
  exit 1
fi
echo "verify: the calendar server accepts the login (207)"
echo
echo "Next, once: make the calendar reachable over https on your tailnet:"
echo "  tailscale serve --bg --https=5232 http://127.0.0.1:${HOST_PORT}"
echo "Then open the setup wizard's Calendar step (or Settings) to download the profile."
