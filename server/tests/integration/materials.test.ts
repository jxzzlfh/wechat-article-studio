import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Document, Packer, Paragraph } from "docx";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { StudioDatabase } from "../../src/db/database.js";
import { MaterialService } from "../../src/services/materials.js";
import { ProjectService } from "../../src/services/projects.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("material extraction", () => {
  it("extracts txt, md, docx and pdf without one damaged file taking down the project", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "materials-test-"));
    dirs.push(dataDir);
    const config = loadConfig({
      dataDir,
      databasePath: path.join(dataDir, "db.sqlite"),
      mockMode: true
    });
    const db = new StudioDatabase(config.databasePath);
    seedUser(db);
    const projects = new ProjectService(db, config);
    const materials = new MaterialService(db, config);
    const project = await projects.create("material-test-user", "素材 fixture");
    const docx = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph("DOCX fixture material text")] }] })
    );
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([400, 300]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText("PDF fixture material text", { x: 30, y: 220, size: 16, font });
    const pdfBytes = await pdf.save();
    const results = await Promise.all([
      materials.addFile(project.id, {
        filename: "one.txt",
        mime: "text/plain",
        bytes: Buffer.from("TXT fixture material text")
      }),
      materials.addFile(project.id, {
        filename: "two.md",
        mime: "text/markdown",
        bytes: Buffer.from("# MD fixture material text")
      }),
      materials.addFile(project.id, {
        filename: "three.docx",
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes: docx
      }),
      materials.addFile(project.id, {
        filename: "four.pdf",
        mime: "application/pdf",
        bytes: pdfBytes
      }),
      materials.addFile(project.id, {
        filename: "broken.pdf",
        mime: "application/pdf",
        bytes: Buffer.from("%PDF-not-valid")
      })
    ]);
    expect(results.slice(0, 4).every((item) => item.status === "ready")).toBe(true);
    expect(results[4]?.status).toBe("failed");
    const summary = await materials.analyze(project.id);
    expect(summary.sources).toHaveLength(4);
    db.close();
  }, 30_000);

  it("accepts files dragged into the browser, where the MIME is empty or octet-stream", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "materials-mime-"));
    dirs.push(dataDir);
    const config = loadConfig({
      dataDir,
      databasePath: path.join(dataDir, "db.sqlite"),
      mockMode: true
    });
    const db = new StudioDatabase(config.databasePath);
    seedUser(db);
    const projects = new ProjectService(db, config);
    const materials = new MaterialService(db, config);
    const project = await projects.create("material-test-user", "拖拽素材");

    // 浏览器拖拽时 File.type 常常为空字符串，或回退为 application/octet-stream。
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([400, 300]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText("dragged pdf material", { x: 30, y: 220, size: 16, font });
    const pdfBytes = await pdf.save();

    const emptyMime = await materials.addFile(project.id, {
      filename: "dragged.txt",
      mime: "",
      bytes: Buffer.from("dragged text material")
    });
    const octetMime = await materials.addFile(project.id, {
      filename: "dragged.md",
      mime: "application/octet-stream",
      bytes: Buffer.from("# dragged markdown")
    });
    const draggedPdf = await materials.addFile(project.id, {
      filename: "dragged.pdf",
      mime: "",
      bytes: Buffer.from(pdfBytes)
    });
    expect([emptyMime, octetMime, draggedPdf].every((item) => item.status === "ready")).toBe(true);

    // 内容与扩展名不符的文件（无论客户端报什么 MIME）由魔数校验拦截。
    await expect(
      materials.addFile(project.id, {
        filename: "fake.pdf",
        mime: "image/jpeg",
        bytes: Buffer.from("/9j/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRof")
      })
    ).rejects.toThrow();
    db.close();
  }, 30_000);
});

function seedUser(db: StudioDatabase): void {
  const timestamp = new Date().toISOString();
  db.raw
    .prepare(
      `INSERT INTO users(
        id,email,password_hash,role,display_name,is_disabled,project_limit,
        job_concurrency_limit,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      "material-test-user",
      "materials@example.test",
      "unused",
      "user",
      "",
      0,
      10,
      2,
      timestamp,
      timestamp
    );
}
