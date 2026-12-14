import { afterEach, describe, expect, it, vi } from "vitest";
import { handleShutdown } from "./lifecycle.js";
import { createLogger } from "./logger.js";

describe("handleShutdown", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.removeAllListeners("SIGTERM");
    process.removeAllListeners("SIGINT");
  });

  it("closes every step in order on SIGTERM, then exits 0", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const order: string[] = [];
    const logger = createLogger("test", "silent");
    const info = vi.spyOn(logger, "info");
    handleShutdown(logger, [
      { name: "http", close: async () => void order.push("http") },
      { name: "redis", close: async () => void order.push("redis") },
    ]);

    process.emit("SIGTERM", "SIGTERM");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));

    expect(order).toEqual(["http", "redis"]);
    expect(info).toHaveBeenCalledWith("shutdown complete");
  });

  it("keeps closing the rest when one step fails", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const closed: string[] = [];
    handleShutdown(createLogger("test", "silent"), [
      { name: "a", close: async () => Promise.reject(new Error("nope")) },
      { name: "b", close: async () => void closed.push("b") },
    ]);

    process.emit("SIGINT", "SIGINT");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(closed).toEqual(["b"]);
  });

  it("exits 1 when shutdown takes longer than the grace period", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    handleShutdown(
      createLogger("test", "silent"),
      [{ name: "stuck", close: () => new Promise(() => {}) }],
      20,
    );

    process.emit("SIGTERM", "SIGTERM");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });
});
