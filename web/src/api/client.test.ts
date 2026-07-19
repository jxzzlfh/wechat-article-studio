import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./client";

describe("api client", () => {
  beforeEach(() => {
    document.cookie = "csrf=test-token";
  });
  it("adds the CSRF header to mutations", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    await api("/api/test", { method: "POST", body: JSON.stringify({}) });
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("x-csrf-token")).toBe("test-token");
    fetchMock.mockRestore();
  });
});
