# Architecture

Agent (Python) -> ingest (validate, 202) -> BullMQ/Redis -> worker (store, detect, diagnose, alert)
-> MongoDB; worker publishes live events on Redis pub/sub -> api (Socket.IO) -> web.
Ingest never writes to MongoDB. The agent only reads from the server it runs on.
See CLAUDE.md for the full service list, ports and engineering rules.
