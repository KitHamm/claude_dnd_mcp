import { describe, expect, it } from "vitest";
import { hashPassword, sha256, sign, verifyPassword, verifySigned } from "../src/auth/crypto.js";
import { LoginLimiter } from "../src/auth/rateLimit.js";

const secret = "x".repeat(32);

describe("passwords", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const h = await hashPassword("hunter2hunter2");
    expect(h).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(h, "hunter2hunter2")).toBe(true);
    expect(await verifyPassword(h, "nope")).toBe(false);
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });
});

describe("signed blobs", () => {
  it("round-trips", () => {
    expect(verifySigned<{ a: number }>(sign({ a: 1 }, secret, 60), secret)?.a).toBe(1);
  });
  it("rejects a tampered payload, a wrong secret, junk and expiry", () => {
    const t = sign({ a: 1 }, secret, 60);
    const [body, mac] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ a: 2, exp: 9999999999 })).toString("base64url");
    expect(verifySigned(`${forged}.${mac}`, secret)).toBeNull();
    expect(verifySigned(t, "y".repeat(32))).toBeNull();
    expect(verifySigned("junk", secret)).toBeNull();
    expect(verifySigned(`${body}.${mac}.extra`, secret)).toBeNull();
    expect(verifySigned(sign({ a: 1 }, secret, -1), secret)).toBeNull();
  });
});

describe("sha256", () => {
  it("is stable hex", () => expect(sha256("a")).toBe("ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb"));
});

describe("LoginLimiter", () => {
  it("blocks after the limit and releases after the window", () => {
    const l = new LoginLimiter(3, 1000);
    for (let i = 0; i < 3; i++) l.recordFailure("k", 0);
    expect(l.isBlocked("k", 500)).toBe(true);
    expect(l.isBlocked("k", 1500)).toBe(false);
    l.recordFailure("k", 2000);
    l.reset("k");
    expect(l.isBlocked("k", 2000)).toBe(false);
  });
});
