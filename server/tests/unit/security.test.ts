import { describe, expect, it } from "vitest";
import {
  decryptValue,
  encryptValue,
  hashPassword,
  maskSecret,
  verifyPassword
} from "../../src/lib/security.js";

describe("security", () => {
  it("hashes passwords with a random salt", async () => {
    const first = await hashPassword("long-password-123");
    const second = await hashPassword("long-password-123");
    expect(first).not.toBe(second);
    await expect(verifyPassword("long-password-123", first)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", first)).resolves.toBe(false);
  });

  it("encrypts settings and masks them for public output", () => {
    const encrypted = encryptValue("secret-value", "a sufficiently long key");
    expect(encrypted).not.toContain("secret-value");
    expect(decryptValue(encrypted, "a sufficiently long key")).toBe("secret-value");
    expect(maskSecret("sk-1234567890")).toBe("sk-***7890");
  });
});
