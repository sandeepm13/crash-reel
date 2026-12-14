# blackbox-agent

Python 3.10+ agent that runs on users' Linux servers. **It only reads; it never changes anything.**
It enrolls once, discovers what runs on the server, records every 5 seconds and sends batches to
ingest. Crash detection and the investigation checklist arrive in Prompt 4 (they subscribe to
the journal through `Agent.add_journal_listener`).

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

## Testing on an Ubuntu VM

```bash
# on the VM, from a copy of this folder
python3 dev/stub_ingest.py --port 4100 &
sudo bash install.sh --token any-token-works-with-the-stub-1234 \
  --ingest-url http://127.0.0.1:4100 --source "$PWD"
systemctl status blackbox-agent         # active (running)
journalctl -u blackbox-agent -f         # agent's own log; the stub prints a batch every 5 s
```

Running `install.sh` again is safe: it reuses the user, virtualenv and key. A different `--token`
(after "rotate key" in the dashboard) makes the agent enroll again.
