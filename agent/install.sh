#!/usr/bin/env bash
# Installs the Blackbox agent as a systemd service. Safe to run more than once.
#
#   curl -fsSL https://<your-blackbox>/install.sh | sudo bash -s -- --token <token>
#
# Options:
#   --token <token>        one-time enrollment token from the dashboard (needed the first time)
#   --ingest-url <url>     where the agent sends data (the dashboard fills this in)
#   --source <pip spec>    what to pip install: a URL, wheel, sdist or local folder
#
# What it does: creates the unprivileged blackbox-agent user, installs the agent into its own
# virtualenv in /opt/blackbox-agent, writes /etc/blackbox/agent.yaml and a systemd unit, then
# starts the service. The agent itself only ever reads from this server.
set -euo pipefail

# The dashboard replaces these two placeholders when it serves this script.
INGEST_URL="@BLACKBOX_INGEST_URL@"
SOURCE="@BLACKBOX_AGENT_SOURCE@"
TOKEN=""

AGENT_USER="blackbox-agent"
INSTALL_DIR="/opt/blackbox-agent"
CONFIG_DIR="/etc/blackbox"
STATE_DIR="/var/lib/blackbox-agent"
UNIT_FILE="/etc/systemd/system/blackbox-agent.service"

say() { printf '\033[1;33m[blackbox]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[blackbox] error:\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --token) TOKEN="${2:-}"; shift 2 ;;
    --ingest-url) INGEST_URL="${2:-}"; shift 2 ;;
    --source) SOURCE="${2:-}"; shift 2 ;;
    -h|--help) echo "usage: install.sh --token <token> [--ingest-url <url>] [--source <pip spec>]"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

# --- 1. Checks --------------------------------------------------------------------------
[ "$(id -u)" -eq 0 ] || die "run as root (with sudo)"
command -v systemctl >/dev/null || die "systemd is required"
case "$INGEST_URL" in @*@|"") die "pass --ingest-url https://ingest.example.com" ;; esac
case "$SOURCE" in @*@|"") die "pass --source <agent package URL or path>" ;; esac

if ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
  die "Python 3.10 or newer is required (python3 --version)"
fi
if ! python3 -c 'import venv, ensurepip' 2>/dev/null; then
  if command -v apt-get >/dev/null; then
    say "installing python3-venv"
    apt-get update -qq && apt-get install -y -qq python3-venv >/dev/null
  else
    die "python3 venv support is missing; install your distribution's python3-venv package"
  fi
fi

# --- 2. User and folders ------------------------------------------------------------------
if ! id -u "$AGENT_USER" >/dev/null 2>&1; then
  say "creating system user $AGENT_USER"
  useradd --system --no-create-home --home-dir "$STATE_DIR" --shell /usr/sbin/nologin "$AGENT_USER"
fi
# systemd-journal: read the journal. adm: read /var/log files such as nginx and auth logs.
for group in systemd-journal adm; do
  getent group "$group" >/dev/null && usermod -a -G "$group" "$AGENT_USER"
done

install -d -m 0750 -o "$AGENT_USER" -g "$AGENT_USER" "$CONFIG_DIR" "$STATE_DIR"
install -d -m 0755 "$INSTALL_DIR"

# --- 3. The agent, in its own virtualenv ----------------------------------------------------
[ -x "$INSTALL_DIR/venv/bin/python" ] || python3 -m venv "$INSTALL_DIR/venv"
say "installing the agent"
"$INSTALL_DIR/venv/bin/pip" install --quiet --upgrade pip
"$INSTALL_DIR/venv/bin/pip" install --quiet --upgrade "$SOURCE"

# --- 4. Config and enrollment token ------------------------------------------------------
cat > "$CONFIG_DIR/agent.yaml" <<EOF
# Blackbox agent settings. Everything else is discovered automatically.
ingest_url: $INGEST_URL
key_file: $CONFIG_DIR/api-key
# Extra log files to follow, beyond the ones the agent finds by itself:
# extra_logs:
#   - /srv/myapp/app.log
EOF
chmod 0644 "$CONFIG_DIR/agent.yaml"

if [ -n "$TOKEN" ]; then
  new_hash="$(printf '%s' "$TOKEN" | sha256sum | cut -d' ' -f1)"
  old_hash="$(cat "$CONFIG_DIR/enrolled-token.sha256" 2>/dev/null || true)"
  if [ "$new_hash" != "$old_hash" ]; then
    # A new token (first install, or after "rotate key"): enroll again with it.
    rm -f "$CONFIG_DIR/api-key" "$CONFIG_DIR/server-id"
    printf '%s\n' "$TOKEN" > "$CONFIG_DIR/enroll-token"
    chown "$AGENT_USER:$AGENT_USER" "$CONFIG_DIR/enroll-token"
    chmod 0600 "$CONFIG_DIR/enroll-token"
  fi
elif [ ! -f "$CONFIG_DIR/api-key" ]; then
  die "this server is not enrolled yet: pass --token from the dashboard"
fi

# --- 5. One narrow sudo rule: 'nginx -t' only (read-only config test) ---------------------------
# Kept in sync with packaging/sudoers.d/blackbox-agent. A broken sudoers file can lock root out,
# so it is checked with visudo before it goes live, and only installed if valid.
if [ -x /usr/sbin/nginx ]; then
  sudoers_tmp="$(mktemp)"
  cat > "$sudoers_tmp" <<'EOF'
# Blackbox agent: allowed to test the nginx configuration (read-only), and nothing else.
blackbox-agent ALL=(root) NOPASSWD: /usr/sbin/nginx -t
EOF
  if visudo -cf "$sudoers_tmp" >/dev/null; then
    install -m 0440 -o root -g root "$sudoers_tmp" /etc/sudoers.d/blackbox-agent
  else
    say "warning: sudoers rule failed visudo; the nginx config check will be skipped"
  fi
  rm -f "$sudoers_tmp"
fi

# --- 6. systemd service --------------------------------------------------------------------
cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Blackbox agent (server flight recorder)
After=network-online.target
Wants=network-online.target

[Service]
User=$AGENT_USER
Group=$AGENT_USER
ExecStart=$INSTALL_DIR/venv/bin/blackbox-agent run
Restart=always
RestartSec=10
# Hard limits, so the recorder can never hurt the server it watches.
CPUQuota=5%
MemoryMax=100M
# /usr, /boot and /etc are read-only, except the agent's own folders. (strict would also
# block the runtime files sudo needs for the nginx config check.)
ProtectSystem=full
ProtectHome=read-only
ReadWritePaths=$CONFIG_DIR $STATE_DIR
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable blackbox-agent >/dev/null 2>&1
systemctl restart blackbox-agent
sleep 2
if systemctl is-active --quiet blackbox-agent; then
  say "running. Check it with: systemctl status blackbox-agent"
else
  die "the service did not start; see: journalctl -u blackbox-agent -n 50"
fi
