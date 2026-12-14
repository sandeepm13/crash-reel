"""A stand-in for ingest, for trying the agent on a VM before the real service exists.

    python3 dev/stub_ingest.py --port 4100

It accepts any enrollment token, then prints a one-line summary of every payload it receives.
Standard library only, so it runs anywhere Python does.
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SERVER_ID = "65f0c0ffee0000000000a001"
API_KEY = "bb_stub-key-for-local-testing-only-000000"


class Handler(BaseHTTPRequestHandler):
    def _body(self) -> dict[str, object]:
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.headers.get("Content-Encoding") == "gzip":
            raw = gzip.decompress(raw)
        return json.loads(raw or b"{}")

    def _reply(self, status: int, body: dict[str, object]) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self) -> None:
        body = self._body()
        stamp = datetime.now().strftime("%H:%M:%S")
        if self.path == "/v1/enroll":
            print(f"{stamp} enroll from {body.get('hostname')} ({body.get('os')})")
            return self._reply(200, {"serverId": SERVER_ID, "apiKey": API_KEY})
        if self.headers.get("X-API-Key") != API_KEY:
            return self._reply(401, {"error": {"code": "unauthorized", "message": "bad key"}})
        if self.path == "/v1/ingest":
            logs = body.get("logs", [])
            print(f"{stamp} batch: {len(body.get('metrics', []))} metrics, {len(logs)} logs")  # type: ignore[arg-type]
        elif self.path == "/v1/discovery":
            print(f"{stamp} discovery: {[s['name'] for s in body.get('services', [])][:8]}")  # type: ignore[union-attr]
        elif self.path == "/v1/evidence":
            print(f"{stamp} evidence: {json.dumps(body.get('crash'))}")
        else:
            return self._reply(404, {"error": {"code": "not_found", "message": "no route"}})
        return self._reply(202, {"accepted": True})

    def log_message(self, *_: object) -> None:  # the summaries above are enough
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=4100)
    args = parser.parse_args()
    sys.stdout.reconfigure(line_buffering=True)  # type: ignore[attr-defined]
    print(f"stub ingest on :{args.port} (token: anything)")
    ThreadingHTTPServer(("0.0.0.0", args.port), Handler).serve_forever()
