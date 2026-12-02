# Source this before calling docker from a background job (CI gate, deploy).
#
# The macOS keychain credential helper hangs ("error getting credentials,
# signal: terminated") when Docker runs outside a GUI session, which blocks even
# public pulls. This points Docker at a private config with a no-op helper.
# Pulls of public images need no credentials; do not `docker login` with it.
career_os_docker_env() {
  local home="${CAREER_OS_CI_HOME:-$HOME/.career-os-ci}"
  local cfg="$home/docker" bin="$home/bin"
  mkdir -p "$cfg" "$bin"
  chmod 700 "$home"
  cat >"$bin/docker-credential-nocreds" <<'H'
#!/bin/sh
case "$1" in
  get) echo "credentials not found in native keychain"; exit 1 ;;
  list) echo '{}' ;;
  *) cat >/dev/null ;;
esac
H
  chmod +x "$bin/docker-credential-nocreds"
  local context
  context="$(docker context show 2>/dev/null || echo default)"
  printf '{\n  "auths": {},\n  "credsStore": "nocreds",\n  "currentContext": "%s"\n}\n' "$context" >"$cfg/config.json"
  local x
  for x in contexts cli-plugins buildx; do
    [ -e "$HOME/.docker/$x" ] && ln -sfn "$HOME/.docker/$x" "$cfg/$x"
  done
  export DOCKER_CONFIG="$cfg"
  case ":$PATH:" in *":$bin:"*) ;; *) export PATH="$bin:$PATH" ;; esac
}
