import { JOB_NAMES } from "@blackbox/shared";
import { decryptSecret } from "@blackbox/shared/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENCRYPTION_KEY, startTestApi, type TestApi } from "./helpers.js";

let api: TestApi;
beforeAll(async () => void (api = await startTestApi()));
afterAll(async () => api.close());

const DISCORD = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789";
const SLACK = "https://hooks.slack.com/" + "services/T0123ABCD/B0123ABCD/abcdefghijklmnopqrstuvwx";

describe("create and list", () => {
  it("encrypts the target and only ever returns the last 4 characters", async () => {
    const me = await api.signup();
    const res = await api
      .as(me.cookie)
      .post("/api/alert-channels")
      .send({ type: "discord", name: "ops", target: DISCORD });
    expect(res.status).toBe(201);
    expect(res.body.channel).toMatchObject({
      type: "discord",
      name: "ops",
      enabled: true,
      targetHint: "…6789",
    });
    const doc = await api.stores.alertChannels.findOne({});
    expect(doc?.target).toMatch(/^v1:/);
    expect(doc?.target).not.toContain("discord.com");
    expect(decryptSecret(doc?.target ?? "", ENCRYPTION_KEY)).toBe(DISCORD);

    const list = await api.as(me.cookie).get("/api/alert-channels");
    const text = JSON.stringify([res.body, list.body]);
    expect(text).not.toContain("webhooks");
    expect(text).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(list.body.channels).toHaveLength(1);
  });

  it("validates the target format per type", async () => {
    const me = await api.signup();
    const bad = [
      { type: "discord", target: SLACK },
      {
        type: "discord",
        target: "http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      },
      {
        type: "discord",
        target: "https://evil.example/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz",
      },
      { type: "slack", target: DISCORD },
      { type: "email", target: "not-an-email" },
      { type: "email", target: DISCORD },
    ];
    for (const entry of bad) {
      const res = await api
        .as(me.cookie)
        .post("/api/alert-channels")
        .send({ name: "x", ...entry });
      expect(res.status, JSON.stringify(entry)).toBe(400);
      expect(res.body.error.details[0].path).toBe("target");
    }
    const ok = await api
      .as(me.cookie)
      .post("/api/alert-channels")
      .send({ type: "email", name: "me", target: "me@example.com" });
    expect(ok.status).toBe(201);
    expect(ok.body.channel.targetHint).toBe("….com");
    expect(
      (await api.as(me.cookie).post("/api/alert-channels").send({ type: "slack", name: "s", target: SLACK }))
        .status,
    ).toBe(201);
  });

  it("limits channels per user", async () => {
    const me = await api.signup();
    for (let i = 0; i < 10; i++) {
      expect(
        (
          await api
            .as(me.cookie)
            .post("/api/alert-channels")
            .send({ type: "email", name: `c${i}`, target: `a${i}@example.com` })
        ).status,
      ).toBe(201);
    }
    expect(
      (
        await api
          .as(me.cookie)
          .post("/api/alert-channels")
          .send({ type: "email", name: "one more", target: "z@example.com" })
      ).status,
    ).toBe(409);
  });

  it("shows each user only their own channels", async () => {
    const a = await api.signup();
    const b = await api.signup();
    await api
      .as(a.cookie)
      .post("/api/alert-channels")
      .send({ type: "email", name: "a", target: "a@example.com" });
    expect((await api.as(b.cookie).get("/api/alert-channels")).body.channels).toEqual([]);
  });
});

describe("delete and test", () => {
  it("deletes a channel, and 404s for someone else's", async () => {
    const owner = await api.signup();
    const intruder = await api.signup();
    const created = await api
      .as(owner.cookie)
      .post("/api/alert-channels")
      .send({ type: "email", name: "x", target: "x@example.com" });
    const id = created.body.channel.id as string;
    expect((await api.as(intruder.cookie).delete(`/api/alert-channels/${id}`)).status).toBe(404);
    expect((await api.as(intruder.cookie).post(`/api/alert-channels/${id}/test`)).status).toBe(404);
    expect(await api.stores.alertChannels.countDocuments({})).toBeGreaterThan(0);
    expect((await api.as(owner.cookie).delete(`/api/alert-channels/${id}`)).status).toBe(204);
    expect((await api.as(owner.cookie).delete(`/api/alert-channels/${id}`)).status).toBe(404);
  });

  it("queues a test alert for the worker, carrying only the channel id", async () => {
    const me = await api.signup();
    const created = await api
      .as(me.cookie)
      .post("/api/alert-channels")
      .send({ type: "discord", name: "d", target: DISCORD });
    const id = created.body.channel.id as string;
    const res = await api.as(me.cookie).post(`/api/alert-channels/${id}/test`);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ queued: true });
    const jobs = await api.queues.alerts.getJobs(["waiting", "delayed", "active"]);
    const job = jobs.find((j) => j.data.channelId === id);
    expect(job?.name).toBe(JOB_NAMES.testAlert);
    expect(JSON.stringify(job?.data)).not.toContain("discord.com");
  });

  it("limits test messages to 5 a minute per user", async () => {
    const me = await api.signup();
    const created = await api
      .as(me.cookie)
      .post("/api/alert-channels")
      .send({ type: "email", name: "e", target: "e@example.com" });
    const id = created.body.channel.id as string;
    for (let i = 0; i < 5; i++)
      expect((await api.as(me.cookie).post(`/api/alert-channels/${id}/test`)).status).toBe(202);
    const blocked = await api.as(me.cookie).post(`/api/alert-channels/${id}/test`);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeTruthy();
  });
});
