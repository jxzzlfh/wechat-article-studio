import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  databasePath: string;
  jwtSecret: string;
  settingsEncryptionKey: string;
  wechatApiBaseUrl: string;
  mockMode: boolean;
  trustProxy: boolean;
  secureCookies: boolean;
  webDist: string;
  vendorDir: string;
}

const asBool = (value: string | undefined, fallback: boolean): boolean =>
  value === undefined ? fallback : ["1", "true", "yes"].includes(value.toLowerCase());

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.DATA_DIR ?? path.join(process.cwd(), "data")
  );
  const nodeEnv = process.env.NODE_ENV ?? "development";
  const config: AppConfig = {
    host: process.env.HOST ?? "0.0.0.0",
    port: Number(process.env.PORT ?? 6688),
    dataDir,
    databasePath: path.join(dataDir, "studio.sqlite"),
    jwtSecret: process.env.JWT_SECRET ?? "development-only-change-me-32-characters",
    settingsEncryptionKey:
      process.env.SETTINGS_ENCRYPTION_KEY ??
      process.env.JWT_SECRET ??
      "development-only-change-me-32-characters",
    wechatApiBaseUrl: (process.env.WECHAT_API_BASE_URL ?? "https://wechat.lifenghua.cn").replace(
      /\/+$/,
      ""
    ),
    mockMode: asBool(process.env.PIPELINE_MOCK_MODE, false),
    trustProxy: asBool(process.env.TRUST_PROXY, nodeEnv === "production"),
    secureCookies: nodeEnv === "production",
    webDist: path.resolve(repoRoot, "web", "dist"),
    vendorDir: path.resolve(repoRoot, "server", "vendor", "xiaohu-wechat-format")
  };
  return { ...config, ...overrides };
}
