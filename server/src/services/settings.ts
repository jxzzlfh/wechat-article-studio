import type { StudioDatabase } from "../db/database.js";
import { decryptValue, encryptValue, maskSecret } from "../lib/security.js";

export const SETTING_GROUPS = ["llm", "image", "wechat", "preferences"] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

const secretKeys = new Set(["api_key", "app_secret"]);

export interface SettingsInput {
  llm?: Record<string, unknown>;
  image?: Record<string, unknown>;
  wechat?: Record<string, unknown>;
  preferences?: Record<string, unknown>;
}

export class SettingsService {
  constructor(
    private readonly db: StudioDatabase,
    private readonly encryptionSecret: string
  ) {}

  update(userId: string, input: SettingsInput): void {
    const upsert = this.db.raw.prepare(`
      INSERT INTO settings(user_id, namespace, key, value, is_secret, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, namespace, key) DO UPDATE SET
        value=excluded.value, is_secret=excluded.is_secret, updated_at=excluded.updated_at
    `);
    this.db.raw.transaction(() => {
      for (const namespace of SETTING_GROUPS) {
        const values = input[namespace];
        if (!values) continue;
        for (const [key, rawValue] of Object.entries(values)) {
          if (rawValue === undefined || rawValue === null || rawValue === "") continue;
          if (typeof rawValue === "string" && rawValue.includes("***")) continue;
          const isSecret = secretKeys.has(key);
          const serialized = JSON.stringify(rawValue);
          const stored = isSecret ? encryptValue(serialized, this.encryptionSecret) : serialized;
          upsert.run(userId, namespace, key, stored, isSecret ? 1 : 0, new Date().toISOString());
        }
      }
    })();
  }

  getInternal(userId: string, namespace?: SettingGroup): Record<string, Record<string, unknown>> {
    const rows = this.db.raw
      .prepare(
        `SELECT namespace, key, value, is_secret FROM settings
         WHERE user_id=? ${namespace ? "AND namespace = ?" : ""}`
      )
      .all(userId, ...(namespace ? [namespace] : [])) as Array<{
      namespace: string;
      key: string;
      value: string;
      is_secret: number;
    }>;
    const result: Record<string, Record<string, unknown>> = {};
    for (const row of rows) {
      const group = (result[row.namespace] ??= {});
      const serialized = row.is_secret ? decryptValue(row.value, this.encryptionSecret) : row.value;
      group[row.key] = JSON.parse(serialized) as unknown;
    }
    return result;
  }

  getPublic(userId: string): Record<string, Record<string, unknown>> {
    const rows = this.db.raw
      .prepare(
        `SELECT namespace, key, value, is_secret, updated_at FROM settings
         WHERE user_id=? ORDER BY namespace, key`
      )
      .all(userId) as Array<{
      namespace: string;
      key: string;
      value: string;
      is_secret: number;
      updated_at: string;
    }>;
    const result: Record<string, Record<string, unknown>> = {};
    for (const namespace of SETTING_GROUPS) result[namespace] = {};
    for (const row of rows) {
      const group = result[row.namespace] ?? (result[row.namespace] = {});
      if (row.is_secret) {
        const value = JSON.parse(decryptValue(row.value, this.encryptionSecret)) as string;
        group[row.key] = {
          configured: Boolean(value),
          masked_value: maskSecret(value),
          updated_at: row.updated_at
        };
      } else {
        group[row.key] = JSON.parse(row.value) as unknown;
      }
    }
    return result;
  }

  get<T>(userId: string, namespace: SettingGroup, key: string, fallback: T): T {
    const settings = this.getInternal(userId, namespace)[namespace];
    return (settings?.[key] as T | undefined) ?? fallback;
  }
}
