#!/usr/bin/env bash
# Triggers one crashlab misbehaviour, for the demo and for checking Blackbox's reports.
#   scripts/demo.sh <scenario>
# Scenarios: leak, cpu, crash, log-storm, db-down, missing-env
# On the VM, crashlab runs as the systemd service "crashlab" (demo/crashlab/crashlab.service).
# The script restarts it first so every run starts from a clean, running service.
set -euo pipefail

BASE_URL="${CRASHLAB_URL:-http://localhost:5000}"
SERVICE="${CRASHLAB_SERVICE:-crashlab}"
SCENARIO="${1:-}"

usage() {
  echo "Usage: $0 <leak|cpu|crash|log-storm|db-down|missing-env>" >&2
  exit 2
}

case "$SCENARIO" in
  leak) EXPECT="killed by the kernel for memory (rule: oom_memory_leak), within about 30 s" ; PATH_="/leak" ;;
  cpu) EXPECT="a high-CPU incident (rule: cpu_saturated), no crash" ; PATH_="/cpu?seconds=${CPU_SECONDS:-90}" ;;
  crash) EXPECT="a service crash with no matching rule, so the AI writes the report" ; PATH_="/crash" ;;
  log-storm) EXPECT="an error-storm incident (rule: error_storm_source)" ; PATH_="/log-storm" ;;
  db-down) EXPECT="a crash explained as an unreachable database (rule: db_unreachable)" ; PATH_="/db-down" ;;
  missing-env) EXPECT="a crash explained as a missing setting (rule: missing_env_variable)" ; PATH_="/missing-env" ;;
  *) usage ;;
esac

if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "$SERVICE.service" >/dev/null 2>&1; then
  echo "Restarting $SERVICE so the run starts clean..."
  sudo systemctl restart "$SERVICE"
  for _ in $(seq 1 20); do
    curl -fsS "$BASE_URL/healthz" >/dev/null 2>&1 && break
    sleep 0.5
  done
fi

echo "Triggering '$SCENARIO'. Expect: $EXPECT"
curl -fsS "$BASE_URL$PATH_"
echo
echo "Now watch the dashboard. A report should appear within about a minute."
