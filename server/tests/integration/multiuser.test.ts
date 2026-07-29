import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type BuiltApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config.js";
import { migrations } from "../../src/db/migrations.js";

process.env.LOG_LEVEL = "silent";

const builtApps: BuiltApp[] = [];
const dirs: string[] = [];

afterEach(async () => {
  while (builtApps.length) await builtApps.pop()!.app.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

async function freshApp(dataDir?: string): Promise<BuiltApp> {
  const root = dataDir ?? mkdtempSync(path.join(os.tmpdir(), "wechat-multiuser-"));
  if (!dataDir) dirs.push(root);
  const built = await buildApp({
    dataDir: root,
    databasePath: path.join(root, "studio.sqlite"),
    jwtSecret: "test-jwt-secret-at-least-thirty-two-chars",
    settingsEncryptionKey: "test-encryption-key-at-least-thirty-two",
    mockMode: true,
    secureCookies: false,
    trustProxy: false,
    cleanupEnabled: false
  } satisfies Partial<AppConfig>);
  builtApps.push(built);
  return built;
}

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
}

function sessionFrom(response: { headers: Record<string, unknown>; json(): unknown }): Session {
  const setCookies = response.headers["set-cookie"] as string | string[];
  const values = (Array.isArray(setCookies) ? setCookies : [String(setCookies)]).map(
    (entry) => entry.split(";", 1)[0]!
  );
  const cookie = values.join("; ");
  const csrf = /(?:^|; )csrf=([^;]+)/.exec(cookie)?.[1];
  const body = response.json() as { user: { id: string } };
  return { cookie, csrf: decodeURIComponent(csrf!), userId: body.user.id };
}

const headers = (session: Session) => ({
  cookie: session.cookie,
  "x-csrf-token": session.csrf
});

async function setupAdmin(built: BuiltApp): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/setup",
    payload: { email: "admin@example.test", password: "admin-password-123" }
  });
  expect(response.statusCode, response.body).toBe(200);
  return sessionFrom(response);
}

async function createInvite(
  built: BuiltApp,
  admin: Session,
  input: Record<string, unknown> = {}
): Promise<{ id: string; code: string }> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/admin/invites",
    headers: headers(admin),
    payload: input
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string; code: string }>();
}

async function register(
  built: BuiltApp,
  email: string,
  code: string,
  expected = 201
): Promise<Session | undefined> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, password: "registered-password-123", invite_code: code }
  });
  expect(response.statusCode, response.body).toBe(expected);
  return expected === 201 ? sessionFrom(response) : undefined;
}

describe("multi-tenant SaaS API", () => {
  it("isolates projects, assets, settings and jobs while preserving admin metadata boundaries", async () => {
    const built = await freshApp();
    const admin = await setupAdmin(built);
    const inviteA = await createInvite(built, admin);
    const inviteB = await createInvite(built, admin);
    const userA = (await register(built, "a@example.test", inviteA.code))!;
    const userB = (await register(built, "b@example.test", inviteB.code))!;

    const projectAResponse = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: headers(userA),
      payload: { title: "A 的私有项目" }
    });
    const projectBResponse = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: headers(userB),
      payload: { title: "B 的私有项目" }
    });
    expect(projectAResponse.statusCode).toBe(201);
    expect(projectBResponse.statusCode).toBe(201);
    const projectA = projectAResponse.json().id as string;
    const projectB = projectBResponse.json().id as string;

    const listA = await built.app.inject({
      method: "GET",
      url: "/api/projects",
      headers: { cookie: userA.cookie }
    });
    expect(listA.json<Array<{ id: string }>>().map((item) => item.id)).toEqual([projectA]);
    expect(
      (
        await built.app.inject({
          method: "GET",
          url: `/api/projects/${projectB}`,
          headers: { cookie: userA.cookie }
        })
      ).statusCode
    ).toBe(404);
    expect(
      (
        await built.app.inject({
          method: "GET",
          url: `/assets/${projectB}/writing/article.final.md`,
          headers: { cookie: userA.cookie }
        })
      ).statusCode
    ).toBe(404);
    expect(
      (
        await built.app.inject({
          method: "GET",
          url: `/api/projects/${projectA}`,
          headers: { cookie: admin.cookie }
        })
      ).statusCode
    ).toBe(404);

    await built.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: headers(userA),
      payload: { llm: { api_key: "sk-user-a-secret", model: "model-a" } }
    });
    await built.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: headers(userB),
      payload: { llm: { api_key: "sk-user-b-secret", model: "model-b" } }
    });
    const settingsA = await built.app.inject({
      method: "GET",
      url: "/api/settings",
      headers: { cookie: userA.cookie }
    });
    const settingsB = await built.app.inject({
      method: "GET",
      url: "/api/settings",
      headers: { cookie: userB.cookie }
    });
    expect(settingsA.body).toContain("model-a");
    expect(settingsA.body).not.toContain("model-b");
    expect(settingsA.body).not.toContain("sk-user-a-secret");
    expect(settingsB.body).toContain("model-b");
    expect(settingsB.body).not.toContain("model-a");

    const adminUsers = await built.app.inject({
      method: "GET",
      url: "/api/admin/users",
      headers: { cookie: admin.cookie }
    });
    expect(adminUsers.statusCode).toBe(200);
    expect(adminUsers.body).not.toContain("password_hash");
    expect(adminUsers.body).not.toContain("sk-user-a-secret");
    expect(adminUsers.body).not.toContain("A 的私有项目");

    built.db.raw
      .prepare(
        `INSERT INTO jobs(id,user_id,project_id,kind,status,progress,created_at)
         VALUES(?,?,?,?,?,?,?)`
      )
      .run(
        "quota-job-a",
        userA.userId,
        projectA,
        "test.pending",
        "queued",
        0,
        new Date().toISOString()
      );
    built.db.raw.prepare("UPDATE users SET job_concurrency_limit=1 WHERE id=?").run(userA.userId);
    const blockedJob = await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectA}/materials/analyze`,
      headers: headers(userA),
      payload: {}
    });
    expect(blockedJob.statusCode).toBe(429);
    expect(blockedJob.json().error.code).toBe("USER_JOB_LIMIT");
  });

  it("enforces invitation states, quotas and administrator safety rules", async () => {
    const built = await freshApp();
    const admin = await setupAdmin(built);

    const bound = await createInvite(built, admin, { bindEmail: "right@example.test" });
    await register(built, "wrong@example.test", bound.code, 400);

    const revoked = await createInvite(built, admin);
    expect(
      (
        await built.app.inject({
          method: "DELETE",
          url: `/api/admin/invites/${revoked.id}`,
          headers: headers(admin)
        })
      ).statusCode
    ).toBe(204);
    await register(built, "revoked@example.test", revoked.code, 400);

    const singleUse = await createInvite(built, admin, { maxUses: 1 });
    const user = (await register(built, "quota@example.test", singleUse.code))!;
    await register(built, "second@example.test", singleUse.code, 400);

    const quotaPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/admin/users/${user.userId}`,
      headers: headers(admin),
      payload: { project_limit: 1, job_concurrency_limit: 1 }
    });
    expect(quotaPatch.statusCode).toBe(200);
    expect(
      (
        await built.app.inject({
          method: "POST",
          url: "/api/projects",
          headers: headers(user),
          payload: { title: "唯一项目" }
        })
      ).statusCode
    ).toBe(201);
    const blockedProject = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: headers(user),
      payload: { title: "超额项目" }
    });
    expect(blockedProject.statusCode).toBe(403);
    expect(blockedProject.json().error.code).toBe("USER_PROJECT_LIMIT");

    expect(
      (
        await built.app.inject({
          method: "POST",
          url: `/api/admin/users/${user.userId}/disable`,
          headers: headers(admin)
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await built.app.inject({
          method: "GET",
          url: "/api/projects",
          headers: { cookie: user.cookie }
        })
      ).statusCode
    ).toBe(401);
    expect(
      (
        await built.app.inject({
          method: "POST",
          url: `/api/admin/users/${user.userId}/enable`,
          headers: headers(admin)
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await built.app.inject({
          method: "GET",
          url: "/api/projects",
          headers: { cookie: user.cookie }
        })
      ).statusCode
    ).toBe(200);

    const deleteSelf = await built.app.inject({
      method: "DELETE",
      url: `/api/admin/users/${admin.userId}`,
      headers: headers(admin)
    });
    expect(deleteSelf.statusCode).toBe(409);
    const demoteLastAdmin = await built.app.inject({
      method: "PATCH",
      url: `/api/admin/users/${admin.userId}`,
      headers: headers(admin),
      payload: { role: "user" }
    });
    expect(demoteLastAdmin.statusCode).toBe(409);

    const deleteUser = await built.app.inject({
      method: "DELETE",
      url: `/api/admin/users/${user.userId}`,
      headers: headers(admin)
    });
    expect(deleteUser.statusCode).toBe(204);
    expect(
      (
        built.db.raw
          .prepare("SELECT COUNT(*) AS count FROM projects WHERE user_id=?")
          .get(user.userId) as { count: number }
      ).count
    ).toBe(0);
    expect(
      (
        built.db.raw
          .prepare("SELECT COUNT(*) AS count FROM settings WHERE user_id=?")
          .get(user.userId) as { count: number }
      ).count
    ).toBe(0);
  });

  it("claims pre-v3 projects and settings when the first administrator is created", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "wechat-upgrade-v1-"));
    dirs.push(dataDir);
    const databasePath = path.join(dataDir, "studio.sqlite");
    const legacy = new Database(databasePath);
    legacy.exec(migrations[0].sql);
    legacy.prepare("UPDATE app_state SET schema_version=1 WHERE id=1").run();
    const timestamp = new Date().toISOString();
    legacy
      .prepare(
        `INSERT INTO projects(
          id,title,mode,current_step,overall_status,step_status_json,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,?)`
      )
      .run(
        "legacy-project",
        "升级前项目",
        "step",
        "materials",
        "draft",
        "{}",
        timestamp,
        timestamp
      );
    legacy
      .prepare("INSERT INTO settings(namespace,key,value,is_secret,updated_at) VALUES(?,?,?,?,?)")
      .run("preferences", "default_theme", JSON.stringify("magazine"), 0, timestamp);
    legacy.close();

    const built = await freshApp(dataDir);
    const before = await built.app.inject({ method: "GET", url: "/api/auth/session" });
    expect(before.json().setup_required).toBe(true);
    const admin = await setupAdmin(built);
    const claimedProject = built.db.raw
      .prepare("SELECT user_id FROM projects WHERE id='legacy-project'")
      .get() as { user_id: string };
    const claimedSetting = built.db.raw
      .prepare("SELECT user_id FROM settings WHERE namespace='preferences' AND key='default_theme'")
      .get() as { user_id: string };
    expect(claimedProject.user_id).toBe(admin.userId);
    expect(claimedSetting.user_id).toBe(admin.userId);
    const list = await built.app.inject({
      method: "GET",
      url: "/api/projects",
      headers: { cookie: admin.cookie }
    });
    expect(list.body).toContain("升级前项目");
    const settings = await built.app.inject({
      method: "GET",
      url: "/api/settings",
      headers: { cookie: admin.cookie }
    });
    expect(settings.body).toContain("magazine");
    expect(built.db.health().schema_version).toBe(3);
  });
});
