import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StudioDatabase } from "../../src/db/database.js";
import { SettingsService } from "../../src/services/settings.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("settings", () => {
  it("does not reveal or overwrite a masked secret", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "settings-test-"));
    dirs.push(dir);
    const db = new StudioDatabase(path.join(dir, "db.sqlite"));
    const service = new SettingsService(db, "test-encryption-key");
    const userId = "settings-test-user";
    service.update(userId, { llm: { api_key: "sk-original-secret", model: "deepseek-chat" } });
    expect(service.getPublic(userId).llm?.api_key).toMatchObject({
      configured: true,
      masked_value: "sk-***cret"
    });
    service.update(userId, { llm: { api_key: "sk-***cret", model: "deepseek-reasoner" } });
    expect(service.get(userId, "llm", "api_key", "")).toBe("sk-original-secret");
    expect(service.get(userId, "llm", "model", "")).toBe("deepseek-reasoner");
    db.close();
  });
});
