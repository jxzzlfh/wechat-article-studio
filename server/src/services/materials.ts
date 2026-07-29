import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import { AppError } from "../lib/errors.js";
import {
  ensureProjectLayout,
  safeFilename,
  safeResolve,
  sha256,
  writeBytes,
  writeUtf8
} from "../lib/files.js";

const ALLOWED = new Map([
  [".txt", ["text/plain"]],
  [".md", ["text/markdown", "text/plain", "application/octet-stream"]],
  [
    ".docx",
    [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/zip",
      "application/octet-stream"
    ]
  ],
  [".pdf", ["application/pdf", "application/octet-stream"]]
]);

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 20;
export const MAX_PROJECT_CHARS = 100_000;

export interface MaterialUpload {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}

export class MaterialService {
  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig
  ) {}

  async addText(projectId: string, text: string): Promise<Record<string, unknown>> {
    if (!text.trim())
      throw new AppError({
        code: "MATERIAL_EMPTY",
        message: "粘贴的素材不能为空",
        statusCode: 400
      });
    return this.add(
      projectId,
      {
        filename: `pasted-${Date.now()}.txt`,
        mime: "text/plain",
        bytes: Buffer.from(text, "utf8")
      },
      "pasted"
    );
  }

  async addFile(projectId: string, upload: MaterialUpload): Promise<Record<string, unknown>> {
    return this.add(projectId, upload, "file");
  }

  private async add(
    projectId: string,
    upload: MaterialUpload,
    kind: string
  ): Promise<Record<string, unknown>> {
    const count = this.db.raw
      .prepare("SELECT COUNT(*) AS count FROM materials WHERE project_id=?")
      .get(projectId) as { count: number };
    if (count.count >= MAX_FILES)
      throw new AppError({
        code: "UPLOAD_TOO_MANY",
        message: `每个项目最多上传 ${MAX_FILES} 份素材`,
        statusCode: 413
      });
    if (upload.bytes.byteLength > MAX_FILE_BYTES)
      throw new AppError({
        code: "UPLOAD_TOO_LARGE",
        message: "单个素材不能超过 20MB",
        statusCode: 413
      });
    const filename = safeFilename(upload.filename);
    const extension = path.extname(filename).toLowerCase();
    if (!ALLOWED.has(extension))
      throw new AppError({
        code: "UPLOAD_TYPE_NOT_ALLOWED",
        message: "只支持 txt、md、docx 和 pdf 素材",
        statusCode: 415
      });
    // 不依据客户端 MIME 判定：浏览器（尤其 .md/.docx）和反向代理常给出空串或与
    // 扩展名不符的值，会导致合法文件被误杀。文件真实类型由下面的魔数校验把关。
    this.verifyMagic(extension, upload.bytes);
    const id = randomUUID();
    const root = await ensureProjectLayout(this.config.dataDir, projectId);
    const originalRelative = `materials/original/${id}-${filename}`;
    const originalPath = safeResolve(root, originalRelative);
    await writeBytes(originalPath, upload.bytes);
    let text = "";
    let status = "ready";
    let error: string | null = null;
    try {
      text = await this.extract(extension, originalPath, upload.bytes);
      if (!text.trim()) throw new Error("没有提取到可用文字；扫描版 PDF 需要先做 OCR");
      this.assertProjectLimit(projectId, text.length);
    } catch (cause) {
      status = "failed";
      error = cause instanceof Error ? cause.message : "素材解析失败";
    }
    const textRelative = status === "ready" ? `materials/extracted/${id}.txt` : null;
    if (textRelative) await writeUtf8(safeResolve(root, textRelative), text);
    this.db.raw
      .prepare(
        `INSERT INTO materials(id,project_id,kind,original_name,mime,size,original_path,text_path,sha256,status,error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        projectId,
        kind,
        filename,
        upload.mime,
        upload.bytes.byteLength,
        originalRelative,
        textRelative,
        sha256(upload.bytes),
        status,
        error,
        new Date().toISOString()
      );
    return {
      id,
      filename,
      mime: upload.mime,
      size: upload.bytes.byteLength,
      status,
      error,
      text,
      text_length: text.length
    };
  }

  private verifyMagic(extension: string, bytes: Uint8Array): void {
    const head = Buffer.from(bytes.subarray(0, 8));
    if (extension === ".pdf" && !head.toString("ascii").startsWith("%PDF-"))
      throw new AppError({
        code: "UPLOAD_MAGIC_MISMATCH",
        message: "文件不是有效 PDF",
        statusCode: 415
      });
    if (extension === ".docx" && !(head[0] === 0x50 && head[1] === 0x4b))
      throw new AppError({
        code: "UPLOAD_MAGIC_MISMATCH",
        message: "文件不是有效 DOCX",
        statusCode: 415
      });
    if ([".txt", ".md"].includes(extension) && head.includes(0))
      throw new AppError({
        code: "UPLOAD_MAGIC_MISMATCH",
        message: "文本素材包含二进制内容",
        statusCode: 415
      });
  }

  private async extract(extension: string, filePath: string, bytes: Uint8Array): Promise<string> {
    if (extension === ".txt" || extension === ".md")
      return Buffer.from(bytes)
        .toString("utf8")
        .replace(/^\uFEFF/, "");
    if (extension === ".docx") return (await mammoth.extractRawText({ path: filePath })).value;
    if (extension === ".pdf") {
      const parser = new PDFParse({ data: Buffer.from(bytes) });
      try {
        return (await parser.getText()).text;
      } finally {
        await parser.destroy();
      }
    }
    throw new Error("不支持的素材格式");
  }

  private assertProjectLimit(projectId: string, incoming: number): void {
    const rows = this.db.raw
      .prepare("SELECT text_path FROM materials WHERE project_id=? AND status='ready'")
      .all(projectId) as Array<{ text_path: string }>;
    let total = incoming;
    for (const row of rows) {
      const root = path.join(this.config.dataDir, "projects", projectId);
      try {
        total += readFileSync(safeResolve(root, row.text_path), "utf8").length;
      } catch {
        // A missing old artifact is surfaced when analysis runs; it must not bypass the new upload validation.
      }
    }
    if (total > MAX_PROJECT_CHARS)
      throw new AppError({
        code: "MATERIAL_TOTAL_TOO_LARGE",
        message: "项目素材合计不能超过 10 万字符",
        statusCode: 413
      });
  }

  async analyze(projectId: string): Promise<Record<string, unknown>> {
    const root = await ensureProjectLayout(this.config.dataDir, projectId);
    const rows = this.db.raw
      .prepare(
        "SELECT id,original_name,text_path FROM materials WHERE project_id=? AND status='ready' AND confirmed=1 ORDER BY created_at"
      )
      .all(projectId) as Array<{ id: string; original_name: string; text_path: string }>;
    if (!rows.length)
      throw new AppError({
        code: "MATERIAL_NONE_CONFIRMED",
        message: "请先添加并确认至少一份素材",
        statusCode: 400
      });
    const sources = await Promise.all(
      rows.map(async (row) => ({
        ...row,
        text: await readFile(safeResolve(root, row.text_path), "utf8")
      }))
    );
    const combined = sources
      .map((source) => `[材料 ${source.id}｜${source.original_name}]\n${source.text}`)
      .join("\n\n");
    const points = summarizeMaterial(sources);
    const result = {
      version: 1,
      total_characters: combined.length,
      sources: sources.map(({ text, ...source }) => ({ ...source, characters: text.length })),
      points
    };
    await writeUtf8(
      safeResolve(root, "analysis/material-summary.json"),
      JSON.stringify(result, null, 2)
    );
    await writeUtf8(safeResolve(root, "analysis/confirmed-materials.txt"), combined);
    return result;
  }

  list(projectId: string): Record<string, unknown>[] {
    return this.db.raw
      .prepare(
        "SELECT id,kind,original_name,mime,size,status,confirmed,error,created_at FROM materials WHERE project_id=? ORDER BY created_at"
      )
      .all(projectId) as Record<string, unknown>[];
  }

  remove(projectId: string, id: string): void {
    const result = this.db.raw
      .prepare("DELETE FROM materials WHERE project_id=? AND id=?")
      .run(projectId, id);
    if (!result.changes)
      throw new AppError({ code: "MATERIAL_NOT_FOUND", message: "素材不存在", statusCode: 404 });
  }
}

function summarizeMaterial(
  sources: Array<{ id: string; text: string }>
): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [];
  for (const source of sources) {
    const chunks = source.text
      .split(/(?<=[。！？!?])\s*|\n+/)
      .map((item) => item.trim())
      .filter((item) => item.length >= 12);
    for (const sentence of chunks.slice(0, 8)) {
      const kind = /\d+(?:\.\d+)?%|\d{2,}/.test(sentence)
        ? "data"
        : /案例|例如|比如|经历/.test(sentence)
          ? "case"
          : "viewpoint";
      result.push({
        id: randomUUID(),
        kind,
        text: sentence.slice(0, 220),
        source_material_id: source.id,
        emphasized: false
      });
    }
  }
  return result.slice(0, 30);
}
