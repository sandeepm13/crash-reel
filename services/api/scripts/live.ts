// Small Socket.IO test client: prints live events for one server.
// Usage: npm run live -w @blackbox/api -- <session-cookie-value> <server-id> [api-url]
import { io } from "socket.io-client";

const [cookie, serverId, url = "http://localhost:4000"] = process.argv.slice(2);
if (!cookie || !serverId) {
  console.error("usage: npm run live -w @blackbox/api -- <bb_session cookie value> <server id> [api url]");
  process.exit(1);
}

const socket = io(url, {
  path: "/api/socket.io",
  transports: ["websocket"],
  extraHeaders: { Cookie: `bb_session=${cookie}` },
});
socket.on("connect_error", (err) => {
  console.error("connect failed:", err.message);
  process.exit(1);
});
socket.on("connect", async () => {
  const ack = (await socket.emitWithAck("subscribe", serverId)) as { ok: boolean; error?: string };
  console.log(ack.ok ? `watching ${serverId} (Ctrl+C to stop)` : `could not subscribe: ${ack.error}`);
  if (!ack.ok) process.exit(1);
});
for (const type of ["metrics", "log", "status", "incident:new", "report:ready"]) {
  socket.on(type, (event: unknown) => console.log(type, JSON.stringify(event)));
}
