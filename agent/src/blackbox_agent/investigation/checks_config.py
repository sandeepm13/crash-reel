"""Configuration checks: nginx config test, systemd unit load errors, TLS certificates."""

from __future__ import annotations

import glob
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from blackbox_agent.investigation.context import CheckContext, CheckOutput, is_unit, trim_raw

_SSL_CERT = re.compile(r"^\s*ssl_certificate\s+([^;]+);", re.MULTILINE)
_NOT_AFTER = re.compile(r"notAfter=(.+)")
_PEM = re.compile(r"-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----")


def check_config(ctx: CheckContext) -> CheckOutput:
    facts: dict[str, str | int | float | bool] = {}
    raw: list[str] = []
    ok = True
    if ctx.runner.which("nginx"):
        # The only privileged command the agent may run; see packaging/sudoers.d/blackbox-agent.
        result = ctx.runner.run(["sudo", "-n", ctx.paths.nginx_bin, "-t"])
        output = (result.stderr + result.stdout).strip()
        facts["nginxConfigOk"] = result.ok
        if not result.ok:
            ok = False
            first_error = next(
                (ln for ln in output.splitlines() if "[emerg]" in ln or "[error]" in ln), ""
            )
            facts["nginxError"] = (
                first_error or output.splitlines()[0] if output else "nginx -t failed"
            )[:500]
        raw.append(output)
    load_errors = ctx.runner.run(
        [
            "systemctl",
            "list-units",
            "--all",
            "--state=not-found,bad-setting,error",
            "--no-legend",
            "--plain",
            "--no-pager",
        ]
    )
    broken = [ln.split()[0] for ln in load_errors.stdout.splitlines() if ln.strip()]
    facts["unitLoadErrors"] = len(broken)
    if broken:
        raw.append("units with load errors: " + ", ".join(broken[:20]))
    if is_unit(ctx.crash.target):
        show = ctx.runner.run(
            ["systemctl", "show", ctx.crash.target, "--property=LoadState,LoadError", "--no-pager"]
        )
        values = dict(line.split("=", 1) for line in show.stdout.splitlines() if "=" in line)
        if values.get("LoadState") not in (None, "", "loaded"):
            ok = False
            facts["targetLoadError"] = values.get("LoadError", values.get("LoadState", ""))[:500]
    if ctx.crash.target in broken:
        ok = False
    return CheckOutput(ok=ok, facts=facts, raw=trim_raw("\n".join(raw)))


def _nginx_cert_paths(ctx: CheckContext) -> list[str]:
    paths: set[str] = set()
    for conf in glob.glob(str(ctx.paths.nginx_dir / "**" / "*"), recursive=True):
        if not os.path.isfile(conf):
            continue
        try:
            with open(conf, encoding="utf-8", errors="replace") as f:
                text = f.read()
        except OSError:
            continue
        paths.update(m.strip().strip("\"'") for m in _SSL_CERT.findall(text))
    return sorted(paths)


def _parse_not_after(output: str) -> datetime | None:
    match = _NOT_AFTER.search(output)
    if not match:
        return None
    # "May  1 00:00:00 2026 GMT": collapse double spaces before parsing
    text = " ".join(match.group(1).split())
    try:
        return datetime.strptime(text, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _expiry_from_file(ctx: CheckContext, path: str) -> datetime | None:
    if not os.access(path, os.R_OK):
        return None
    return _parse_not_after(
        ctx.runner.run(["openssl", "x509", "-noout", "-enddate", "-in", path]).stdout
    )


def _expiry_from_server(ctx: CheckContext, domain: str) -> datetime | None:
    """Live keys are root-only, so ask the local TLS server for the certificate it serves."""
    hello = ctx.runner.run(
        ["openssl", "s_client", "-connect", "127.0.0.1:443", "-servername", domain],
        timeout=4,
        stdin="",
    )
    pem = _PEM.search(hello.stdout)
    if not pem:
        return None
    return _parse_not_after(
        ctx.runner.run(["openssl", "x509", "-noout", "-enddate"], stdin=pem.group(0)).stdout
    )


def _domain_of(path: str) -> str:
    parts = Path(path).parts
    return (
        parts[parts.index("live") + 1]
        if "live" in parts and parts.index("live") + 1 < len(parts)
        else ""
    )


def check_certificates(ctx: CheckContext) -> CheckOutput:
    candidates = set(_nginx_cert_paths(ctx))
    candidates.update(glob.glob(str(ctx.paths.letsencrypt_live / "*" / "cert.pem")))
    for domain_dir in glob.glob(str(ctx.paths.letsencrypt_live / "*")):
        candidates.add(os.path.join(domain_dir, "cert.pem"))
    results: list[tuple[str, datetime]] = []
    for path in sorted(candidates):
        expiry = _expiry_from_file(ctx, path)
        if expiry is None and (domain := _domain_of(path)):
            expiry = _expiry_from_server(ctx, domain)
        if expiry is not None:
            results.append((path, expiry))
    facts: dict[str, str | int | float | bool] = {"certificates": len(results)}
    expired = [(p, e) for p, e in results if e <= ctx.now]
    facts["expired"] = len(expired)
    if results:
        path, soonest = min(results, key=lambda r: r[1])
        facts["soonestExpiryDays"] = int((soonest - ctx.now).total_seconds() // 86_400)
        facts["soonestCertificate"] = path
        facts["soonestDomain"] = _domain_of(path) or os.path.basename(os.path.dirname(path))
    raw = "\n".join(f"{p} notAfter={e.strftime('%Y-%m-%d %H:%M:%S')} UTC" for p, e in results)
    return CheckOutput(ok=not expired, facts=facts, raw=trim_raw(raw))
