# blackbox-agent

Python 3.10+ agent that runs on users' Linux servers. **It only reads; it never changes anything.**
It enrolls once, discovers what runs on the server, records every 5 seconds and sends batches to
ingest. When something crashes it runs the investigation checklist and sends an evidence bundle.

## Layout

| Module | Job |
| --- | --- |
| `config.py` | Settings from `/etc/blackbox/agent.yaml` or `BLACKBOX_*` env vars. Only `ingest_url` and `key_file` matter; `extra_logs` is optional. |
| `enroll.py` | Trades the installer's one-time token (`/etc/blackbox/enroll-token`) for the API key (`/etc/blackbox/api-key`, mode 600). Never logs the key. |
| `discovery.py` | Running systemd services, listening ports, containers (from journald, never the Docker socket) and known software with log paths. At start and every 10 minutes. |
| `recorder.py` | CPU, memory, swap, disk `/`, load, network deltas and the top 10 processes by memory. |
| `logs/journal.py` | `journalctl -f -o json` in a thread, resuming after the saved cursor. |
| `logs/files.py` | Tails discovered and extra log files; survives rename and copytruncate rotation. |
| `logs/levels.py` | Level from a JSON `level` field, then journal `PRIORITY`, then keywords. |
| `batcher.py` | Builds `Batch` payloads (shared schema limits; overflow carries to the next batch). |
| `sender.py` | gzip + `X-API-Key`; 720-item buffer (about 1 hour), exponential backoff with jitter, evidence priority lane. |
| `detectors.py` | Crash detection on the same journal stream: `service_failed` (systemd "Failed with result"), `oom_kill` (kernel; the unit comes from `task_memcg`), `container_exit` (Podman journal events, or "container die ... exitCode=N name=X" lines), with a 2-minute debounce per target. Crashes older than 10 minutes (replayed after a restart) are ignored. |
| `investigation/` | The 14 checks, run in parallel with a 5 s limit each (15 s overall). A failing check records `error` and never stops the others. `ok: false` means the check found a problem or could not run. |
| `redact.py` | Masks passwords, tokens, API keys, private keys, connection strings and bearer headers in every fact and raw output before sending. |
| `selfmon.py` | Logs the agent's own CPU and memory every minute; warns past 1% CPU or 50 MB. |

The journal cursor is saved only after the batch holding those lines is delivered, so a restart
neither skips nor resends lines (unless the buffer overflowed during a long outage, which is logged).

## Development (any OS)

From the repo root: `npm run agent:setup` once, then `npm test` / `npm run lint` include pytest and
ruff. JSON Schemas in `agent/schemas/` are generated from `packages/shared` (`npm run schemas:export`).

Try the loop locally without Linux (journal and services are skipped, metrics still flow):

```bash
python dev/stub_ingest.py --port 4199          # terminal 1
mkdir -p /tmp/bb && echo some-long-enroll-token > /tmp/bb/enroll-token
BLACKBOX_INGEST_URL=http://127.0.0.1:4199 BLACKBOX_KEY_FILE=/tmp/bb/api-key \
  BLACKBOX_STATE_DIR=/tmp/bb/state .venv/bin/python -m blackbox_agent run   # terminal 2
```

## Manual investigation

`sudo -u blackbox-agent /opt/blackbox-agent/venv/bin/blackbox-agent investigate --target nginx.service`
sends a `manual` evidence bundle; add `--dry-run` to print it instead.

Permissions: the agent is a normal user (groups `systemd-journal`, `adm`). Its only sudo right is
`/usr/sbin/nginx -t` (`packaging/sudoers.d/blackbox-agent`, installed after `visudo -cf`).
Deploy marker: if your CI writes `/etc/blackbox/last-deploy` (for example the version), the
`recent_changes` check reports it.

Known limits: certificates under `/etc/letsencrypt/live` are root-only, so their expiry is read from
the local TLS server on 127.0.0.1:443. Plain Docker does not log container exits to the journal, so
only Podman or systemd-managed containers trigger `container_exit`.

## Testing on an Ubuntu VM

```bash
# on the VM, from a copy of this folder
python3 dev/stub_ingest.py --port 4100 &
sudo bash install.sh --token any-token-works-with-the-stub-1234 \
  --ingest-url http://127.0.0.1:4100 --source "$PWD"
systemctl status blackbox-agent         # active (running)
journalctl -u blackbox-agent -f         # agent's own log; the stub prints a batch every 5 s

# crash test: a unit that gets SIGKILLed produces one evidence bundle within 15 s
sudo systemd-run --unit=test --property=Restart=no sleep 600
sudo systemctl kill --signal=SIGKILL test.service   # the stub prints "evidence: {...}"
```

Running `install.sh` again is safe: it reuses the user, virtualenv and key. A different `--token`
(after "rotate key" in the dashboard) makes the agent enroll again.
