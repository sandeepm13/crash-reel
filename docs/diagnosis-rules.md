# Diagnosis rules

A rule says: "if the evidence looks like this, here is what happened, why, and how to fix it".
Rules are YAML files in `services/worker/rules/`. Anyone can add one without touching code. The
worker validates every file at startup and refuses to start if one is broken, naming the file
and the problem. Edit a rule, restart the worker.

## One complete rule

```yaml
id: disk_full_docker_logs # lowercase, digits, _ ; must match the file name (disk_full_docker_logs.yaml)
title: "Disk full: Docker container logs filled it up"
appliesTo: crash # crash (evidence from the agent) or threshold (metrics)
confidence: high # high | medium | low
when: # every condition must hold
  - check_failed: disk
  - fact: disk.maxUsedPct
    op: ">="
    value: 90
  - log_contains: "/var/lib/docker/containers"
    in: [disk]
whatHappened: >-
  The disk on {{disk.maxUsedMount}} is {{disk.maxUsedPct}}% full, so {{target}} stopped.
why:
  - "The biggest folder is {{biggest_folder}} ({{disk.biggestFolderMb}} MB)."
fixNow:
  - text: "Empty the container log files."
    command: "sudo sh -c 'truncate -s 0 /var/lib/docker/containers/*/*-json.log'"
prevent: >-
  Tell Docker to rotate logs (max-size 10m, max-file 3) in /etc/docker/daemon.json.
```

## Conditions (`when`)

| Condition                                               | Meaning                                                                                                                             |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `fact: <check>.<fact>` + `op` + `value`                 | Compare a fact from an investigation check. Ops: `>= <= > < == !=`. A missing fact never matches                                    |
| `log_contains: <regex>` (+ `in`, `ignore_case`)         | Regex over the raw output of checks. Default for crashes: `kernel_log` and `service_logs`; for threshold rules: the window's errors |
| `crash_kind_is: kind` or `[kinds]`                      | `service_failed`, `container_exit`, `oom_kill`, `manual`                                                                            |
| `check_failed: <check>`                                 | The check found a problem or could not run (`ok: false`)                                                                            |
| `incident_rule_is: memory_high`                         | Threshold rules only: `memory_high`, `disk_full`, `error_storm`, `cpu_high`                                                         |
| `metric: m`, `stat: max\|min\|avg\|last`, `op`, `value` | Over the incident window. Metrics: `memUsedPct`, `cpu`, `diskUsedPct`, `swapUsedPct`, `load1`                                       |
| `metric_rising: m`, `min_per_minute: n`                 | The series rises at least n points per minute (least squares, needs 6+ points)                                                      |

Check ids and the facts each check reports are in `packages/shared/src/contracts/v1/evidence.ts` and
`agent/src/blackbox_agent/investigation/`. Use single-quoted YAML strings for regexes so backslashes stay literal.

## Placeholders

`{{name}}` works in `whatHappened`, `why`, `fixNow` and `prevent`. Available: `target`, `crash_kind`,
`exit_code`, `signal`, `process`, `biggest_folder`, `port`, `port_process`, `nginx_error`, `domain`,
`packages`, `source`, `value`, any `{{check.fact}}`, and any named group of a `log_contains` regex
(`(?<env_var>[A-Z_]+)` gives `{{env_var}}`). An unknown name fails validation; a known name with no
value shows as `<name>`.

Values come from the user's server, so inside a `command` a value is only inserted if it has no
spaces or shell characters; otherwise `<name>` is shown instead.

## Choosing between rules

When several match: highest `confidence` first, then the rule with the most conditions. Write a
general rule at `medium` and a specific one at `high` and the specific one wins. The report's
`evidenceLines` are the exact log lines and facts that made the rule match.

## Testing a rule

Add a case to `services/worker/src/diagnosis/rules.test.ts` (a fixture bundle that should match,
plus whatever it must beat). Run `npm test`.
