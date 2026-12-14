"""The recording loop: sample every 5 s, collect logs, batch, send; discover every 10 minutes."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable

import httpx

from blackbox_agent.batcher import BatchBuilder
from blackbox_agent.clock import utc_now_iso
from blackbox_agent.config import Settings
from blackbox_agent.discovery import discover, log_paths_from
from blackbox_agent.enroll import Credentials
from blackbox_agent.logs.cursor import CursorStore
from blackbox_agent.logs.files import FileTailer
from blackbox_agent.logs.journal import EntryListener, JournalFollower
from blackbox_agent.logs.levels import detect_level
from blackbox_agent.recorder import Recorder
from blackbox_agent.runner import Runner
from blackbox_agent.selfmon import SelfMonitor
from blackbox_agent.sender import Outgoing, Sender

log = logging.getLogger(__name__)

TICK_SECONDS = 5.0
DISCOVERY_EVERY_SECONDS = 600.0
SHUTDOWN_FLUSH_SECONDS = 5.0


class Agent:
    def __init__(
        self,
        settings: Settings,
        credentials: Credentials,
        client: httpx.Client,
        runner: Runner,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.settings = settings
        self.credentials = credentials
        self.runner = runner
        self._clock = clock
        self.sender = Sender(client, credentials.api_key)
        self.cursors = CursorStore(settings.cursor_file)
        self.journal = JournalFollower(self.cursors)
        self.files = FileTailer(list(settings.extra_logs))
        self.recorder = Recorder()
        self.batches = BatchBuilder()
        self.selfmon = SelfMonitor()
        self._next_discovery = 0.0

    def add_journal_listener(self, listener: EntryListener) -> None:
        """The hook crash detectors use: every journal entry, the moment it is read."""
        self.journal.add_listener(listener)

    def run_discovery(self) -> None:
        found = discover(self.runner)
        self.files.set_paths(sorted(set(log_paths_from(found)) | set(self.settings.extra_logs)))
        body = {"serverId": self.credentials.server_id, "sentAt": utc_now_iso(), **found}
        self.sender.enqueue(Outgoing("/v1/discovery", body))
        log.info(
            "discovery: %d services, %d containers, %d ports, %d log files",
            len(found["services"]),
            len(found["containers"]),
            len(found["ports"]),
            len(self.files.paths),
        )

    def tick(self) -> None:
        now_iso = utc_now_iso()
        if self._clock() >= self._next_discovery:
            self._next_discovery = self._clock() + DISCOVERY_EVERY_SECONDS
            try:
                self.run_discovery()
            except Exception:
                log.exception("discovery failed")

        self.batches.add_metrics(self.recorder.sample_metrics(now_iso))
        self.batches.add_processes(self.recorder.sample_processes(now_iso))
        for entry in self.journal.drain(limit=20_000):
            self.batches.add_log(entry.t, entry.source, entry.level, entry.line, entry.cursor)
        for source, line in self.files.poll():
            self.batches.add_log(now_iso, source, detect_level(line), line)

        built = self.batches.build(self.credentials.server_id, now_iso)
        if built:
            cursor = built.cursor
            on_delivered = (lambda: self.cursors.save(cursor)) if cursor else None
            self.sender.enqueue(Outgoing("/v1/ingest", built.body, on_delivered=on_delivered))
        self.selfmon.tick()

    def run(self, stop: threading.Event) -> None:
        self.journal.start()
        sender_thread = threading.Thread(
            target=self.sender.run_forever, args=(stop,), name="sender", daemon=True
        )
        sender_thread.start()
        log.info("recording every %.0f s to %s", TICK_SECONDS, self.settings.ingest_url)
        next_tick = self._clock()
        while not stop.is_set():
            try:
                self.tick()
            except Exception:
                log.exception("tick failed")
            next_tick += TICK_SECONDS
            # Skip missed ticks after a long pause (suspend, clock jump) instead of bursting.
            next_tick = max(next_tick, self._clock())
            stop.wait(max(0.0, next_tick - self._clock()))
        self.journal.stop()
        sender_thread.join(timeout=2)
        self.sender.flush(SHUTDOWN_FLUSH_SECONDS)
        log.info("stopped")
