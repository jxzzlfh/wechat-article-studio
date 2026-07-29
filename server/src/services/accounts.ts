import { randomBytes, randomUUID } from "node:crypto";
import type { StudioDatabase } from "../db/database.js";
import { AppError } from "../lib/errors.js";
import type { AuthenticatedUser, UserRecord, UserRole } from "../types.js";

const now = (): string => new Date().toISOString();
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export interface InviteInput {
  maxUses?: number;
  expiresInHours?: number;
  bindEmail?: string;
}

export class AccountService {
  constructor(private readonly db: StudioDatabase) {}

  count(): number {
    return (this.db.raw.prepare("SELECT COUNT(*) AS count FROM users").get() as { count: number })
      .count;
  }

  getById(id: string): UserRecord | undefined {
    return this.db.raw.prepare("SELECT * FROM users WHERE id=?").get(id) as UserRecord | undefined;
  }

  getByEmail(email: string): UserRecord | undefined {
    return this.db.raw.prepare("SELECT * FROM users WHERE email=?").get(normalizeEmail(email)) as
      UserRecord | undefined;
  }

  toAuthenticatedUser(user: UserRecord, csrf: string): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      displayName: user.display_name,
      projectLimit: user.project_limit,
      jobConcurrencyLimit: user.job_concurrency_limit,
      csrf
    };
  }

  setupAdmin(email: string, passwordHash: string): UserRecord {
    const normalized = normalizeEmail(email);
    const timestamp = now();
    const id = randomUUID();
    this.db.raw.transaction(() => {
      if (this.count() !== 0)
        throw new AppError({
          code: "AUTH_SETUP_COMPLETE",
          message: "管理员已经创建，不能再次初始化",
          statusCode: 409
        });
      this.db.raw
        .prepare(
          `INSERT INTO users(
            id,email,password_hash,role,display_name,is_disabled,project_limit,
            job_concurrency_limit,created_at,updated_at
          ) VALUES(?,?,?,'admin','',0,10,2,?,?)`
        )
        .run(id, normalized, passwordHash, timestamp, timestamp);
      this.db.raw.prepare("UPDATE projects SET user_id=? WHERE user_id IS NULL").run(id);
      this.db.raw.prepare("UPDATE settings SET user_id=? WHERE user_id='__unclaimed__'").run(id);
      this.db.raw
        .prepare(
          "UPDATE jobs SET user_id=? WHERE user_id IS NULL AND project_id IN (SELECT id FROM projects WHERE user_id=?)"
        )
        .run(id, id);
      this.db.raw.prepare("UPDATE app_state SET setup_completed_at=? WHERE id=1").run(timestamp);
    })();
    return this.requireById(id);
  }

  register(email: string, passwordHash: string, inviteCode: string): UserRecord {
    const normalized = normalizeEmail(email);
    const timestamp = now();
    const id = randomUUID();
    this.db.raw.transaction(() => {
      if (this.getByEmail(normalized))
        throw new AppError({
          code: "AUTH_EMAIL_EXISTS",
          message: "该邮箱已经注册",
          statusCode: 409
        });
      const invite = this.db.raw
        .prepare("SELECT * FROM invite_codes WHERE code=?")
        .get(inviteCode.trim()) as
        | {
            id: string;
            max_uses: number;
            used_count: number;
            bind_email: string | null;
            expires_at: string | null;
            revoked_at: string | null;
          }
        | undefined;
      if (!invite)
        throw new AppError({
          code: "INVITE_INVALID",
          message: "邀请码无效",
          statusCode: 400
        });
      if (invite.revoked_at)
        throw new AppError({
          code: "INVITE_REVOKED",
          message: "邀请码已被吊销",
          statusCode: 400
        });
      if (invite.expires_at && invite.expires_at <= timestamp)
        throw new AppError({
          code: "INVITE_EXPIRED",
          message: "邀请码已过期",
          statusCode: 400
        });
      if (invite.used_count >= invite.max_uses)
        throw new AppError({
          code: "INVITE_EXHAUSTED",
          message: "邀请码已用尽",
          statusCode: 400
        });
      if (invite.bind_email && normalizeEmail(invite.bind_email) !== normalized)
        throw new AppError({
          code: "INVITE_EMAIL_MISMATCH",
          message: "该邀请码仅限指定邮箱使用",
          statusCode: 400
        });
      this.db.raw
        .prepare(
          `INSERT INTO users(
            id,email,password_hash,role,display_name,is_disabled,project_limit,
            job_concurrency_limit,created_at,updated_at
          ) VALUES(?,?,?,'user','',0,10,2,?,?)`
        )
        .run(id, normalized, passwordHash, timestamp, timestamp);
      const updated = this.db.raw
        .prepare(
          `UPDATE invite_codes SET used_count=used_count+1
           WHERE id=? AND revoked_at IS NULL AND used_count < max_uses
             AND (expires_at IS NULL OR expires_at > ?)`
        )
        .run(invite.id, timestamp);
      if (updated.changes !== 1)
        throw new AppError({
          code: "INVITE_UNAVAILABLE",
          message: "邀请码已不可用，请向管理员获取新邀请码",
          statusCode: 409
        });
    })();
    return this.requireById(id);
  }

  markLogin(id: string): void {
    const timestamp = now();
    this.db.raw
      .prepare("UPDATE users SET last_login_at=?,updated_at=? WHERE id=?")
      .run(timestamp, timestamp, id);
  }

  listMetadata(): Array<Record<string, unknown>> {
    return this.db.raw
      .prepare(
        `SELECT
          u.id,u.email,u.role,u.display_name AS displayName,u.is_disabled,
          u.project_limit,u.job_concurrency_limit,u.created_at,u.last_login_at,
          (SELECT COUNT(*) FROM projects p WHERE p.user_id=u.id) AS project_count,
          (SELECT COUNT(*) FROM jobs j
            WHERE j.user_id=u.id AND j.status IN ('queued','running')) AS active_job_count
        FROM users u
        ORDER BY u.created_at ASC`
      )
      .all() as Array<Record<string, unknown>>;
  }

  getMetadata(id: string): Record<string, unknown> {
    const row = this.listMetadata().find((item) => item.id === id);
    if (!row)
      throw new AppError({ code: "USER_NOT_FOUND", message: "用户不存在", statusCode: 404 });
    return row;
  }

  update(
    id: string,
    input: {
      displayName?: string;
      role?: UserRole;
      projectLimit?: number;
      jobConcurrencyLimit?: number;
    }
  ): UserRecord {
    const user = this.requireById(id);
    this.db.raw.transaction(() => {
      if (
        user.role === "admin" &&
        input.role === "user" &&
        (this.adminCount() <= 1 || (!user.is_disabled && this.enabledAdminCount() <= 1))
      )
        throw new AppError({
          code: "ADMIN_LAST_REQUIRED",
          message: "不能降级最后一个管理员",
          statusCode: 409
        });
      this.db.raw
        .prepare(
          `UPDATE users SET display_name=?,role=?,project_limit=?,
           job_concurrency_limit=?,updated_at=? WHERE id=?`
        )
        .run(
          input.displayName?.trim() ?? user.display_name,
          input.role ?? user.role,
          input.projectLimit ?? user.project_limit,
          input.jobConcurrencyLimit ?? user.job_concurrency_limit,
          now(),
          id
        );
    })();
    return this.requireById(id);
  }

  setDisabled(id: string, disabled: boolean): UserRecord {
    const user = this.requireById(id);
    if (disabled && user.role === "admin" && this.enabledAdminCount() <= 1)
      throw new AppError({
        code: "ADMIN_LAST_REQUIRED",
        message: "不能禁用最后一个可用管理员",
        statusCode: 409
      });
    this.db.raw
      .prepare("UPDATE users SET is_disabled=?,updated_at=? WHERE id=?")
      .run(disabled ? 1 : 0, now(), id);
    return this.requireById(id);
  }

  resetPassword(id: string, passwordHash: string): void {
    this.requireById(id);
    this.db.raw
      .prepare("UPDATE users SET password_hash=?,updated_at=? WHERE id=?")
      .run(passwordHash, now(), id);
  }

  assertDeleteAllowed(currentUserId: string, targetId: string): UserRecord {
    if (currentUserId === targetId)
      throw new AppError({
        code: "ADMIN_DELETE_SELF",
        message: "不能删除当前登录的管理员",
        statusCode: 409
      });
    const target = this.requireById(targetId);
    if (
      target.role === "admin" &&
      (this.adminCount() <= 1 || (!target.is_disabled && this.enabledAdminCount() <= 1))
    )
      throw new AppError({
        code: "ADMIN_LAST_REQUIRED",
        message: "不能删除最后一个管理员",
        statusCode: 409
      });
    return target;
  }

  deleteRecord(id: string): void {
    this.db.raw.transaction(() => {
      this.db.raw.prepare("DELETE FROM settings WHERE user_id=?").run(id);
      this.db.raw.prepare("DELETE FROM users WHERE id=?").run(id);
    })();
  }

  createInvite(adminId: string, input: InviteInput): Record<string, unknown> {
    const id = randomUUID();
    const code = randomBytes(18).toString("base64url");
    const createdAt = now();
    const maxUses = input.maxUses ?? 1;
    const expiresAt =
      input.expiresInHours === undefined
        ? null
        : new Date(Date.now() + input.expiresInHours * 3_600_000).toISOString();
    const bindEmail = input.bindEmail ? normalizeEmail(input.bindEmail) : null;
    this.db.raw
      .prepare(
        `INSERT INTO invite_codes(
          id,code,created_by,max_uses,used_count,bind_email,expires_at,created_at
        ) VALUES(?,?,?,?,0,?,?,?)`
      )
      .run(id, code, adminId, maxUses, bindEmail, expiresAt, createdAt);
    return {
      id,
      code,
      created_by: adminId,
      max_uses: maxUses,
      used_count: 0,
      bind_email: bindEmail,
      expires_at: expiresAt,
      revoked_at: null,
      created_at: createdAt,
      status: "available"
    };
  }

  listInvites(): Array<Record<string, unknown>> {
    const timestamp = now();
    const rows = this.db.raw
      .prepare(
        `SELECT id,code,created_by,max_uses,used_count,bind_email,expires_at,revoked_at,created_at
         FROM invite_codes ORDER BY created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      ...row,
      status: row.revoked_at
        ? "revoked"
        : row.expires_at && String(row.expires_at) <= timestamp
          ? "expired"
          : Number(row.used_count) >= Number(row.max_uses)
            ? "exhausted"
            : "available"
    }));
  }

  revokeInvite(id: string): void {
    const result = this.db.raw
      .prepare("UPDATE invite_codes SET revoked_at=? WHERE id=? AND revoked_at IS NULL")
      .run(now(), id);
    if (!result.changes)
      throw new AppError({
        code: "INVITE_NOT_FOUND",
        message: "邀请码不存在或已吊销",
        statusCode: 404
      });
  }

  private requireById(id: string): UserRecord {
    const user = this.getById(id);
    if (!user)
      throw new AppError({ code: "USER_NOT_FOUND", message: "用户不存在", statusCode: 404 });
    return user;
  }

  private adminCount(): number {
    return (
      this.db.raw.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin'").get() as {
        count: number;
      }
    ).count;
  }

  private enabledAdminCount(): number {
    return (
      this.db.raw
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND is_disabled=0")
        .get() as { count: number }
    ).count;
  }
}
