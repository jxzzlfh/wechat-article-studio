import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError } from "./errors.js";

export function safeResolve(root: string, ...segments: string[]): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, ...segments);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolved !== resolvedRoot && !resolved.startsWith(prefix)) {
    throw new AppError({
      code: "PATH_OUTSIDE_ROOT",
      message: "文件路径超出项目目录",
      statusCode: 400
    });
  }
  return resolved;
}

export function safeFilename(name: string): string {
  const base = path
    .basename(name)
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-")
    .trim();
  if (!base || base === "." || base === "..") {
    throw new AppError({ code: "UPLOAD_INVALID_NAME", message: "文件名无效", statusCode: 400 });
  }
  return base.slice(0, 180);
}

export async function writeUtf8(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

export async function writeBytes(filePath: string, content: Uint8Array): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

export async function readUtf8(filePath: string): Promise<string> {
  return readFile(filePath, "utf8");
}

export function sha256(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function projectRoot(dataDir: string, projectId: string): string {
  if (!/^[a-f0-9-]{36}$/.test(projectId)) {
    throw new AppError({ code: "PROJECT_INVALID_ID", message: "项目编号无效", statusCode: 400 });
  }
  return safeResolve(path.join(dataDir, "projects"), projectId);
}

export async function ensureProjectLayout(dataDir: string, projectId: string): Promise<string> {
  const root = projectRoot(dataDir, projectId);
  const dirs = [
    "materials/original",
    "materials/extracted",
    "analysis",
    "writing",
    "prompts/writer",
    "prompts/images",
    "images/cover",
    "images/illustrations",
    "formatting/themes",
    "publishing",
    "logs"
  ];
  await Promise.all(dirs.map((dir) => mkdir(safeResolve(root, dir), { recursive: true })));
  return root;
}
