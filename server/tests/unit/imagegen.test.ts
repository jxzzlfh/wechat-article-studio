import { describe, expect, it } from "vitest";
import { pickSizeTier, resolveImageEndpoint } from "../../src/services/imagegen.js";

describe("resolveImageEndpoint", () => {
  it("passes through the standard Ark endpoint as-is", () => {
    expect(
      resolveImageEndpoint("https://ark.cn-beijing.volces.com/api/v3/images/generations")
    ).toBe("https://ark.cn-beijing.volces.com/api/v3/images/generations");
  });

  it("passes through the Agent Plan endpoint as-is", () => {
    expect(
      resolveImageEndpoint(
        "https://ark.cn-beijing.volces.com/api/plan/v3/images/generations"
      )
    ).toBe("https://ark.cn-beijing.volces.com/api/plan/v3/images/generations");
  });

  it("appends the standard path for a legacy root-domain config", () => {
    expect(resolveImageEndpoint("https://ark.cn-beijing.volces.com")).toBe(
      "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    );
  });

  it("trims trailing slashes before deciding", () => {
    expect(
      resolveImageEndpoint("https://ark.cn-beijing.volces.com/api/plan/v3/images/generations/")
    ).toBe("https://ark.cn-beijing.volces.com/api/plan/v3/images/generations");
  });
});

describe("pickSizeTier", () => {
  it("uses lowercase tiers for the standard provider", () => {
    expect(pickSizeTier(512, 512, "ark-standard")).toBe("2k");
    expect(pickSizeTier(2350, 1000, "ark-standard")).toBe("2k");
    expect(pickSizeTier(3000, 2000, "ark-standard")).toBe("3k");
    expect(pickSizeTier(4000, 3000, "ark-standard")).toBe("4k");
  });

  it("uses uppercase tiers for the Agent Plan provider (per official examples)", () => {
    expect(pickSizeTier(512, 512, "ark-agent-plan")).toBe("2K");
    expect(pickSizeTier(3000, 2000, "ark-agent-plan")).toBe("3K");
    expect(pickSizeTier(4000, 3000, "ark-agent-plan")).toBe("4K");
  });
});
