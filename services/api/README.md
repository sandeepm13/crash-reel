# services/api

The dashboard backend: accounts, servers, metrics, logs, incidents, replay, alert channels and
live updates. See CLAUDE.md for its role and `docs/architecture.md` for the endpoint table.
Run with `npm run dev -w @blackbox/api` (or `npm run dev` for all).

## Settings (see `.env.example`)

| Variable                                   | Meaning                                                                     |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| `API_PORT`                                 | Default 4000.                                                               |
| `MONGODB_URI`, `REDIS_URL`, `REDIS_PREFIX` | Same values as ingest and worker.                                           |
| `JWT_SECRET`                               | Signs the session cookie, at least 32 characters.                           |
| `PUBLIC_URL`                               | Dashboard address: install command, trusted origin, Secure cookie if https. |
| `ALERTS_ENCRYPTION_KEY`                    | Same as the worker's: webhook URLs are encrypted here, decrypted there.     |
| `BCRYPT_COST`                              | Default 12.                                                                 |
| `LOGIN_MAX_ATTEMPTS`                       | Per email + IP per 15 minutes, default 5.                                   |
| `SIGNUP_MAX_PER_HOUR`                      | Per IP, default 10.                                                         |

## Try it with curl

```bash
# Sign up (the session cookie is saved in jar.txt)
curl -s -c jar.txt -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"a-long-password-1"}' localhost:4000/api/auth/signup

# Add a server: the answer contains the install command for your Linux VM
curl -s -b jar.txt -H 'content-type: application/json' \
  -d '{"name":"web-01"}' localhost:4000/api/servers

curl -s -b jar.txt localhost:4000/api/servers
```

Live events: connect Socket.IO to `http://localhost:4000` with `path: "/api/socket.io"` and the
session cookie, emit `subscribe` with a server id (the ack says `{ok:true}` or `{ok:false,error}`),
then listen for `metrics`, `log`, `status`, `incident:new` and `report:ready`.
`npm run live -w @blackbox/api -- <cookie-value> <server-id>` does exactly that.

In development, `/api/docs` lists the endpoints and `/api/openapi.json` is the OpenAPI 3.1 spec,
generated from the same Zod schemas the routes validate with. Neither exists in production.

## Decisions worth knowing

- **Ownership:** every route looks the record up by id _and_ owner. Someone else's id, an unknown
  id and a malformed id all answer the same `404`, so ids can't be probed.
- **CSRF:** `SameSite=Lax` cookie, a check that `Origin` (when a browser sends it) is the dashboard,
  and JSON-only bodies, which an HTML form can't send.
- **Login limit:** 5 tries per 15 minutes per email + IP counts every attempt, successful or not.
- **Logs search `q`:** a case-insensitive substring match within the server and time range
  (default last 24 h, at most 7 days), so partial words and IPs work.
- **Live events:** each api replica forwards Redis events only to its own sockets (`io.local`);
  forwarding through the Redis adapter as well would deliver every event once per replica.
- **Test alert:** the api only queues a `test-alert` job; the worker decrypts the target and sends.
  A failed test is logged by the worker, not shown in the dashboard yet.
