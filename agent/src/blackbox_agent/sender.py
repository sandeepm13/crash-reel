"""Delivers payloads to ingest: gzip, API key, bounded buffer, backoff with jitter.

Evidence goes in a priority lane that is always sent before normal batches.
"""

from __future__ import annotations

import gzip
import json
import logging
import random
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx

log = logging.getLogger(__name__)

MAX_BUFFERED = 720  # one hour of 5-second batches
BACKOFF_BASE_SECONDS = 1.0
BACKOFF_MAX_SECONDS = 60.0
MAX_SENDS_PER_ROUND = 50


@dataclass
class Outgoing:
    path: str
    body: dict[str, object]
    priority: bool = False
    on_delivered: Callable[[], None] | None = field(default=None, repr=False)


def backoff_delay(attempt: int, rng: Callable[[], float] = random.random) -> float:
    """Exponential backoff with "equal jitter": half fixed, half random.

    The random half spreads many agents out after an ingest outage; the fixed half makes
    sure we never retry in a tight loop.
    """
    capped = min(BACKOFF_MAX_SECONDS, BACKOFF_BASE_SECONDS * (2**attempt))
    return capped / 2 + rng() * capped / 2


def _retry_after(response: httpx.Response) -> float | None:
    value = response.headers.get("retry-after")
    try:
        return max(0.0, float(value)) if value is not None else None
    except ValueError:
        return None


class Sender:
    def __init__(
        self,
        client: httpx.Client,
        api_key: str,
        clock: Callable[[], float] = time.monotonic,
        rng: Callable[[], float] = random.random,
        max_buffered: int = MAX_BUFFERED,
    ) -> None:
        self._client = client
        self._api_key = api_key
        self._clock = clock
        self._rng = rng
        self._max = max_buffered
        self._priority: deque[Outgoing] = deque()
        self._normal: deque[Outgoing] = deque()
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._attempt = 0
        self._next_attempt_at = 0.0
        self._auth_warned = False
        self.dropped = 0
        self.delivered = 0

    def __len__(self) -> int:
        with self._lock:
            return len(self._priority) + len(self._normal)

    def enqueue(self, item: Outgoing) -> None:
        with self._lock:
            if len(self._priority) + len(self._normal) >= self._max:
                victim = self._normal if self._normal else self._priority
                victim.popleft()
                self.dropped += 1
                log.warning("send buffer full (%d); dropped the oldest batch", self._max)
            (self._priority if item.priority else self._normal).append(item)
            if item.priority:
                # Evidence should not wait out a long backoff earned by ordinary batches.
                self._next_attempt_at = min(self._next_attempt_at, self._clock())
        self._wake.set()

    def _head(self) -> Outgoing | None:
        with self._lock:
            return (
                self._priority[0] if self._priority else (self._normal[0] if self._normal else None)
            )

    def _pop(self, item: Outgoing) -> None:
        with self._lock:
            lane = self._priority if self._priority and self._priority[0] is item else self._normal
            if lane and lane[0] is item:
                lane.popleft()

    def _post(self, item: Outgoing) -> httpx.Response:
        payload = gzip.compress(json.dumps(item.body, separators=(",", ":")).encode("utf-8"))
        headers = {
            "Content-Type": "application/json",
            "Content-Encoding": "gzip",
            "X-API-Key": self._api_key,
        }
        return self._client.post(item.path, content=payload, headers=headers)

    def _fail(self, now: float, delay: float | None = None) -> float:
        wait = delay if delay is not None else backoff_delay(self._attempt, self._rng)
        self._attempt += 1
        self._next_attempt_at = now + wait
        return wait

    def send_ready(self) -> float:
        """Sends what it can now; returns seconds until it should be called again."""
        for _ in range(MAX_SENDS_PER_ROUND):
            now = self._clock()
            if now < self._next_attempt_at:
                return self._next_attempt_at - now
            item = self._head()
            if item is None:
                return BACKOFF_MAX_SECONDS
            try:
                response = self._post(item)
            except httpx.HTTPError as exc:
                log.warning("send to %s failed: %s", item.path, type(exc).__name__)
                return self._fail(now)

            status = response.status_code
            if 200 <= status < 300:
                self._pop(item)
                self._attempt = 0
                self._auth_warned = False
                self.delivered += 1
                if item.on_delivered:
                    item.on_delivered()
                continue
            if status in (401, 403):
                if not self._auth_warned:
                    log.error("ingest rejected the API key; reinstall with a new dashboard command")
                    self._auth_warned = True
                return self._fail(now)
            if status == 429:
                return self._fail(now, _retry_after(response))
            if status in (400, 413, 422):
                # The payload itself is wrong; resending it would fail forever.
                log.error(
                    "ingest refused a payload to %s (HTTP %d); dropping it", item.path, status
                )
                self._pop(item)
                self.dropped += 1
                continue
            log.warning("ingest answered HTTP %d; will retry", status)
            return self._fail(now)
        return 0.0

    def run_forever(self, stop: threading.Event) -> None:
        while not stop.is_set():
            wait = self.send_ready()
            self._wake.clear()
            self._wake.wait(timeout=min(wait, 5.0))

    def flush(self, timeout: float) -> None:
        """Best effort on shutdown: try to deliver what is buffered, within a time limit."""
        deadline = self._clock() + timeout
        while len(self) and self._clock() < deadline:
            wait = self.send_ready()
            if wait > 0:
                break
