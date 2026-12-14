from __future__ import annotations

import gzip
import json

import httpx

from blackbox_agent.sender import BACKOFF_MAX_SECONDS, Outgoing, Sender, backoff_delay


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class Ingest:
    """A scripted ingest: answers each request with the next status in the list."""

    def __init__(self, statuses: list[int], headers: dict[str, str] | None = None) -> None:
        self.statuses = statuses
        self.headers = headers or {}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        status = self.statuses.pop(0) if self.statuses else 202
        if status == -1:
            raise httpx.ConnectError("refused")
        return httpx.Response(status, headers=self.headers)


def make_sender(ingest: Ingest, clock: FakeClock, max_buffered: int = 720) -> Sender:
    client = httpx.Client(base_url="http://ingest.test", transport=httpx.MockTransport(ingest))
    return Sender(client, "bb_secret", clock=clock, rng=lambda: 0.5, max_buffered=max_buffered)


def test_sends_gzip_json_with_the_api_key() -> None:
    ingest, clock = Ingest([202]), FakeClock()
    sender = make_sender(ingest, clock)
    delivered: list[bool] = []
    sender.enqueue(Outgoing("/v1/ingest", {"a": 1}, on_delivered=lambda: delivered.append(True)))
    sender.send_ready()
    request = ingest.requests[0]
    assert request.headers["X-API-Key"] == "bb_secret"
    assert request.headers["Content-Encoding"] == "gzip"
    assert json.loads(gzip.decompress(request.content)) == {"a": 1}
    assert delivered == [True] and len(sender) == 0


def test_backoff_grows_exponentially_and_is_capped() -> None:
    assert [backoff_delay(n, lambda: 0.0) for n in range(4)] == [0.5, 1.0, 2.0, 4.0]
    assert backoff_delay(20, lambda: 1.0) == BACKOFF_MAX_SECONDS
    assert 0.75 <= backoff_delay(1, lambda: 0.5) <= 2.0


def test_retries_after_failures_with_backoff_then_resets() -> None:
    ingest, clock = Ingest([-1, 503, 202]), FakeClock()
    sender = make_sender(ingest, clock)
    sender.enqueue(Outgoing("/v1/ingest", {"n": 1}))

    first_wait = sender.send_ready()
    assert first_wait == backoff_delay(0, lambda: 0.5)
    assert sender.send_ready() > 0 and len(ingest.requests) == 1  # too early: no new request

    clock.now += first_wait
    second_wait = sender.send_ready()
    assert second_wait == backoff_delay(1, lambda: 0.5) and len(ingest.requests) == 2

    clock.now += second_wait
    sender.send_ready()
    assert len(sender) == 0 and sender.delivered == 1


def test_honours_retry_after_on_429() -> None:
    ingest, clock = Ingest([429], headers={"Retry-After": "7"}), FakeClock()
    sender = make_sender(ingest, clock)
    sender.enqueue(Outgoing("/v1/ingest", {}))
    assert sender.send_ready() == 7.0


def test_drops_payloads_ingest_says_are_invalid() -> None:
    ingest, clock = Ingest([400, 202]), FakeClock()
    sender = make_sender(ingest, clock)
    sender.enqueue(Outgoing("/v1/ingest", {"bad": True}))
    sender.enqueue(Outgoing("/v1/ingest", {"good": True}))
    sender.send_ready()
    assert sender.dropped == 1 and sender.delivered == 1


def test_keeps_retrying_when_the_key_is_rejected() -> None:
    ingest, clock = Ingest([401]), FakeClock()
    sender = make_sender(ingest, clock)
    sender.enqueue(Outgoing("/v1/ingest", {}))
    assert sender.send_ready() > 0 and len(sender) == 1


def test_full_buffer_drops_the_oldest() -> None:
    ingest, clock = Ingest([-1]), FakeClock()
    sender = make_sender(ingest, clock, max_buffered=3)
    for n in range(5):
        sender.enqueue(Outgoing("/v1/ingest", {"n": n}))
    assert len(sender) == 3 and sender.dropped == 2
    clock.now += 100
    sender.send_ready()
    sent = [json.loads(gzip.decompress(r.content))["n"] for r in ingest.requests]
    assert (
        sent[0] == 2
    )  # 0 and 1 were dropped (the first attempt above was for n=2 after a failure)


def test_priority_items_jump_the_queue_and_skip_the_wait() -> None:
    ingest, clock = Ingest([-1]), FakeClock()
    sender = make_sender(ingest, clock)
    sender.enqueue(Outgoing("/v1/ingest", {"kind": "batch"}))
    assert sender.send_ready() > 0  # now in backoff
    sender.enqueue(Outgoing("/v1/evidence", {"kind": "evidence"}, priority=True))
    sender.send_ready()
    kinds = [json.loads(gzip.decompress(r.content))["kind"] for r in ingest.requests]
    assert kinds == ["batch", "evidence", "batch"]
