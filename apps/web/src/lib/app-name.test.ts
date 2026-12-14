import { describe, expect, it } from "vitest";
import { appName } from "./app-name";

describe("appName", () => {
  it("falls back to the codename", () => {
    expect(appName({})).toBe("Blackbox");
    expect(appName({ NEXT_PUBLIC_APP_NAME: "  " })).toBe("Blackbox");
  });
  it("uses the configured name", () => {
    expect(appName({ NEXT_PUBLIC_APP_NAME: "Skybox" })).toBe("Skybox");
  });
});
