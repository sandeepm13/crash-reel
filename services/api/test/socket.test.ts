import { liveChannel, type v1 } from "@blackbox/shared";
import { ObjectId } from "mongodb";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ORIGIN, startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
const open: Socket[] = [];
beforeAll(async () => void (api = await startTestApi()));
afterEach(() => open.splice(0).forEach((s) => s.close()));
afterAll(async () => api.close());

function client(cookie?: string, origin = ORIGIN): Socket {
  const socket = connect(`http://127.0.0.1:${api.port}`, {
    path: "/api/socket.io",
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: { ...(cookie ? { Cookie: cookie } : {}), Origin: origin },
  });
  open.push(socket);
  return socket;
}

const connected = (s: Socket) =>
  new Promise<void>((resolve, reject) => {
    s.once("connect", resolve);
    s.once("connect_error", (e) => reject(e));
  });
const subscribe = (s: Socket, id: string) =>
  s.timeout(3000).emitWithAck("subscribe", id) as Promise<{ ok: boolean; error?: string }>;
const nextEvent = <T>(s: Socket, name: string) => new Promise<T>((resolve) => s.once(name, resolve));

const statusEvent = (serverId: string): v1.LiveEvent => ({
  type: "status",
  serverId,
  status: "online",
  at: new Date().toISOString(),
});
const publish = (serverId: string, event: unknown) =>
  api.redis.publish(liveChannel(serverId), JSON.stringify(event));

describe("handshake", () => {
  it("refuses a socket without a session", async () => {
    await expect(connected(client())).rejects.toThrow("unauthorized");
  });

  it("refuses a bad cookie", async () => {
    await expect(connected(client("bb_session=garbage"))).rejects.toThrow("unauthorized");
  });

  it("refuses a page from another origin even with a valid session", async () => {
    const me = await api.signup();
    await expect(connected(client(me.cookie, "https://evil.example"))).rejects.toBeTruthy();
  });

  it("accepts a signed-in user", async () => {
    const me = await api.signup();
    await connected(client(me.cookie));
  });
});

describe("rooms", () => {
  it("lets a user join only rooms of servers they own", async () => {
    const owner = await api.signup();
    const other = await api.signup();
    const mine = await api.createServerDoc(owner.userId);
    const socket = client(owner.cookie);
    await connected(socket);
    expect(await subscribe(socket, mine._id.toHexString())).toEqual({ ok: true });
    expect(await subscribe(socket, new ObjectId().toHexString())).toEqual({ ok: false, error: "not_found" });
    expect(await subscribe(socket, "nope")).toEqual({ ok: false, error: "invalid" });
    const intruder = client(other.cookie);
    await connected(intruder);
    expect(await subscribe(intruder, mine._id.toHexString())).toEqual({ ok: false, error: "not_found" });
  });

  it("forwards live events to the owner's room only", async () => {
    const owner = await api.signup();
    const other = await api.signup();
    const server = await api.createServerDoc(owner.userId);
    const otherServer = await api.createServerDoc(other.userId);
    const id = server._id.toHexString();
    const ownerSocket = client(owner.cookie);
    const otherSocket = client(other.cookie);
    await Promise.all([connected(ownerSocket), connected(otherSocket)]);
    await subscribe(ownerSocket, id);
    await subscribe(otherSocket, otherServer._id.toHexString());
    const leaked: unknown[] = [];
    otherSocket.on("status", (e) => leaked.push(e));

    const received = nextEvent<v1.LiveEvent>(ownerSocket, "status");
    // Give the psubscribe a moment, then publish as the worker would.
    await new Promise((r) => setTimeout(r, 200));
    await publish(id, statusEvent(id));
    expect(await received).toMatchObject({ type: "status", serverId: id, status: "online" });
    await new Promise((r) => setTimeout(r, 200));
    expect(leaked).toEqual([]);
  });

  it("forwards each event type under its own name and drops malformed ones", async () => {
    const owner = await api.signup();
    const server = await api.createServerDoc(owner.userId);
    const id = server._id.toHexString();
    const socket = client(owner.cookie);
    await connected(socket);
    await subscribe(socket, id);
    const metrics = nextEvent<v1.LiveEvent>(socket, "metrics");
    const seen: unknown[] = [];
    socket.on("status", (e) => seen.push(e));
    await new Promise((r) => setTimeout(r, 200));
    await api.redis.publish(liveChannel(id), "not json");
    await publish(id, { type: "status", serverId: id, status: "exploded" });
    await publish(id, {
      type: "metrics",
      serverId: id,
      point: {
        t: new Date().toISOString(),
        cpu: 5,
        memUsedPct: 1,
        swapUsedPct: 0,
        diskUsedPct: 1,
        load1: 0,
        netInKb: 0,
        netOutKb: 0,
      },
    });
    expect(((await metrics) as { point: { cpu: number } }).point.cpu).toBe(5);
    expect(seen).toEqual([]);
  });

  it("stops events after unsubscribe", async () => {
    const owner = await api.signup();
    const server = await api.createServerDoc(owner.userId);
    const id = server._id.toHexString();
    const socket = client(owner.cookie);
    await connected(socket);
    await subscribe(socket, id);
    await socket.timeout(3000).emitWithAck("unsubscribe", id);
    const seen: unknown[] = [];
    socket.on("status", (e) => seen.push(e));
    await new Promise((r) => setTimeout(r, 200));
    await publish(id, statusEvent(id));
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toEqual([]);
  });
});
