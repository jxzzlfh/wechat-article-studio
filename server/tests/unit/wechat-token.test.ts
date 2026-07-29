import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { StudioDatabase } from "../../src/db/database.js";
import { ProjectService } from "../../src/services/projects.js";
import { SettingsService } from "../../src/services/settings.js";
import { WechatService } from "../../src/services/wechat.js";

const dirs: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  while (servers.length)
    await new Promise<void>((resolve, reject) =>
      servers.pop()!.close((error) => (error ? reject(error) : resolve()))
    );
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("WeChat token cache", () => {
  it("caches access tokens independently for each user", async () => {
    const calls: string[] = [];
    const mock = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const appId = url.searchParams.get("appid") ?? "missing";
      calls.push(appId);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ access_token: `token-${appId}`, expires_in: 7200 }));
    });
    servers.push(mock);
    await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
    const address = mock.address();
    if (!address || typeof address === "string") throw new Error("mock server did not bind");

    const dataDir = mkdtempSync(path.join(os.tmpdir(), "wechat-token-users-"));
    dirs.push(dataDir);
    const config = loadConfig({
      dataDir,
      databasePath: path.join(dataDir, "studio.sqlite"),
      mockMode: false,
      wechatApiBaseUrl: `http://127.0.0.1:${address.port}`
    });
    const db = new StudioDatabase(config.databasePath);
    const settings = new SettingsService(db, "wechat-token-test-encryption-key");
    settings.update("user-a", {
      wechat: { app_id: "wx-a", app_secret: "secret-a" }
    });
    settings.update("user-b", {
      wechat: { app_id: "wx-b", app_secret: "secret-b" }
    });
    const service = new WechatService(db, config, settings, new ProjectService(db, config));
    const tokenAccess = service as unknown as {
      getAccessToken(userId: string, force?: boolean): Promise<string>;
    };

    expect(await tokenAccess.getAccessToken("user-a")).toBe("token-wx-a");
    expect(await tokenAccess.getAccessToken("user-a")).toBe("token-wx-a");
    expect(await tokenAccess.getAccessToken("user-b")).toBe("token-wx-b");
    expect(await tokenAccess.getAccessToken("user-b")).toBe("token-wx-b");
    expect(calls).toEqual(["wx-a", "wx-b"]);
    db.close();
  });
});
