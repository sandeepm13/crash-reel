# crashlab

A small app that misbehaves on purpose (port 5000), so you can watch Blackbox catch and explain real failures. Run it on a test VM, never on a server you care about.

| Route                 | What it does                                     | What Blackbox should say                        |
| --------------------- | ------------------------------------------------ | ----------------------------------------------- |
| `GET /leak`           | Allocates memory until the kernel kills it       | Rule `oom_memory_leak`                          |
| `GET /cpu?seconds=60` | Burns a CPU core on a worker thread (1 to 600 s) | Threshold incident: CPU saturated               |
| `GET /crash`          | Throws an uncaught error and exits               | No rule matches, so the AI report               |
| `GET /log-storm`      | 500 error lines a second for 30 s                | Threshold incident: error storm from `crashlab` |
| `GET /db-down`        | Retries a database that is not there, then exits | Rule `db_unreachable`                           |
| `GET /missing-env`    | Exits because `DATABASE_URL` is not set          | Rule `missing_env_variable`                     |

All routes answer `202` straight away and do the damage afterwards. `GET /` is a health check.

## Run it

```bash
npm run dev -w @blackbox/crashlab        # local, port 5000
curl localhost:5000/cpu?seconds=20
```

Settings (`.env.example`): `CRASHLAB_PORT`, and `CRASHLAB_LEAK_LIMIT_MB` (default 1024), a safety cap so `/leak` cannot exhaust a laptop. On the VM, `MemoryMax=512M` in the unit kills it first.

## On a VM

`crashlab.service` is a systemd unit with `Restart=no` (so the crash stays visible) and `MemoryMax=512M`, and `DATABASE_URL` is deliberately unset. `scripts/demo.sh <scenario>` restarts the service, calls the route and prints what Blackbox should show. Scenarios: `leak`, `cpu`, `crash`, `log-storm`, `db-down`, `missing-env`.

## Test

`npm test -- demo/crashlab` runs the scenarios against an injected environment, so nothing really crashes.
