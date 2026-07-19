import path from "node:path";
import { describe, expect, it } from "vitest";
import { safeFilename, safeResolve } from "../../src/lib/files.js";

describe("safe files", () => {
  it("keeps resolved paths inside the project root", () => {
    const root = path.resolve("data/projects/example");
    expect(safeResolve(root, "images/cover.png")).toBe(path.join(root, "images", "cover.png"));
    expect(() => safeResolve(root, "../../outside.txt")).toThrow(/超出项目目录/);
  });

  it("removes path traversal from filenames", () => {
    expect(safeFilename("../../report.md")).toBe("report.md");
    expect(() => safeFilename("..")).toThrow();
  });
});
