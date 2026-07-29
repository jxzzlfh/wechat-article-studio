import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp, type BuiltApp } from "../../src/app.js";

const dirs: string[] = [];
async function freshApp(): Promise<BuiltApp> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "save-article-verify-"));
  dirs.push(dataDir);
  const built = await buildApp({
    dataDir,
    databasePath: path.join(dataDir, "studio.sqlite"),
    jwtSecret: "test-jwt-secret-at-least-thirty-two-characters",
    settingsEncryptionKey: "test-encryption-key-at-least-thirty-two",
    mockMode: true,
    secureCookies: false,
    trustProxy: false
  });
  return built;
}

async function teardown(built: BuiltApp): Promise<void> {
  await built.app.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
}

async function setupSession(built: BuiltApp): Promise<{ cookie: string; csrf: string }> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/setup",
    payload: { password: "a-long-test-password" }
  });
  expect(response.statusCode).toBe(200);
  const setCookies = response.headers["set-cookie"] as unknown as string[];
  const values = (Array.isArray(setCookies) ? setCookies : [String(setCookies)]).map(
    (entry) => entry.split(";", 1)[0]!
  );
  const cookie = values.join("; ");
  const csrf = /(?:^|; )csrf=([^;]+)/.exec(cookie)?.[1];
  return { cookie, csrf: decodeURIComponent(csrf!) };
}

describe("saveArticle confirms the writing step (regression)", () => {
  it("PATCH /article transitions writing from awaiting_user to succeeded", async () => {
    const built = await freshApp();
    try {
      const session = await setupSession(built);
      const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };

      const projectResponse = await built.app.inject({
        method: "POST",
        url: "/api/projects",
        headers,
        payload: { title: "回归验证", mode: "step" }
      });
      expect(projectResponse.statusCode).toBe(201);
      const projectId = projectResponse.json().id as string;

      // Simulate the exact state articleRunner leaves behind in step mode:
      // writing = awaiting_user ("待确认") after the body was generated.
      const before = built.db.raw
        .prepare("SELECT step_status_json FROM projects WHERE id=?")
        .get(projectId) as { step_status_json: string };
      const steps = JSON.parse(before.step_status_json) as Record<
        string,
        { status: string; message?: string }
      >;
      steps.writing = { status: "awaiting_user", message: "正文已生成，可编辑确认" };
      built.db.raw
        .prepare("UPDATE projects SET step_status_json=? WHERE id=?")
        .run(JSON.stringify(steps), projectId);

      // User edits in the markdown editor and clicks "保存当前版本".
      const save = await built.app.inject({
        method: "PATCH",
        url: `/api/projects/${projectId}/article`,
        headers,
        payload: { markdown: `# 回归验证\n\n编辑后的正文。` }
      });
      expect(save.statusCode, save.body).toBe(200);
      expect(typeof save.json().version).toBe("number");

      // Re-fetch the project the same way the frontend does after reload().
      const after = await built.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}`,
        headers: { cookie: session.cookie }
      });
      expect(after.statusCode).toBe(200);
      const writingStatus = after.json<{ steps: Record<string, { status: string }> }>().steps
        .writing?.status;
      expect(writingStatus, `expected succeeded, got ${writingStatus}`).toBe("succeeded");
    } finally {
      await teardown(built);
    }
  }, 30_000);
});
