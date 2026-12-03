import { describe, it, expect, beforeEach } from "vitest";
import { setup } from "./helpers";
import { ownerLogin } from "@/lib/owner-login";
import { ownerPassword } from "@/lib/auth";
import { setOwnerPassword, startMfa, confirmMfa, totpAt, revokeSessions, getEpoch, verifyTotp, disableMfa } from "@/lib/owner-accounts";
import { createTenant } from "@/lib/seed";

beforeEach(() => { delete process.env.OWNER_TENANT_SLUG; });
describe("R0-03 вход владельца", () => {
  it("несколько салонов: без указания салона вход не выбирает первый", async () => {
    const c = await setup();
    const r = await ownerLogin(c.db, { password: ownerPassword() });
    expect(r).toMatchObject({ ok: false, error: "salon_required" });
  });
  it("общий пароль подходит только назначенному салону, чужой салон закрыт", async () => {
    const c = await setup(); process.env.OWNER_TENANT_SLUG = "a";
    expect((await ownerLogin(c.db, { salon: "a", password: ownerPassword() })).ok).toBe(true);
    expect(await ownerLogin(c.db, { salon: "b", password: ownerPassword() })).toMatchObject({ ok: false, error: "wrong_password" });
    expect(await ownerLogin(c.db, { salon: "нет", password: "x" })).toMatchObject({ ok: false, error: "salon_unknown" });
  });
  it("один салон: указывать его не нужно", async () => {
    const { createSqlite } = await import("@/lib/db");
    const db = await createSqlite(":memory:"); await createTenant(db, { slug: "solo", name: "Solo" });
    expect((await ownerLogin(db, { password: ownerPassword() })).ok).toBe(true);
  });
  it("личный пароль салона: короткий отклоняется, свой работает, общий больше не нужен", async () => {
    const c = await setup(); process.env.OWNER_TENANT_SLUG = "a";
    await expect(setOwnerPassword(c.db, c.tenantId, "short")).rejects.toThrow();
    await setOwnerPassword(c.db, c.tenantId, "очень-длинный-пароль-1");
    expect((await ownerLogin(c.db, { salon: "a", password: "очень-длинный-пароль-1" })).ok).toBe(true);
    expect((await ownerLogin(c.db, { salon: "a", password: ownerPassword() })).ok).toBe(false);
  });
  it("второй шаг: код обязателен, неверный и старый отклоняются", async () => {
    const c = await setup(); process.env.OWNER_TENANT_SLUG = "a";
    const s = await startMfa(c.db, c.tenantId);
    expect(await confirmMfa(c.db, c.tenantId, "000000")).toBe(false);
    expect(await confirmMfa(c.db, c.tenantId, totpAt(s, Date.now()))).toBe(true);
    expect(await ownerLogin(c.db, { salon: "a", password: ownerPassword() })).toMatchObject({ ok: false, error: "code_required" });
    expect(await ownerLogin(c.db, { salon: "a", password: ownerPassword(), code: "123456" })).toMatchObject({ ok: false, error: "wrong_code" });
    expect((await ownerLogin(c.db, { salon: "a", password: ownerPassword(), code: totpAt(s, Date.now()) })).ok).toBe(true);
    expect(verifyTotp(s, totpAt(s, Date.now() - 5 * 60_000))).toBe(false);
    await disableMfa(c.db, c.tenantId);
    expect((await ownerLogin(c.db, { salon: "a", password: ownerPassword() })).ok).toBe(true);
  });
  it("RFC 6238: известный тестовый вектор", () => {
    expect(totpAt("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000)).toBe("287082");
  });
  it("«выйти везде» увеличивает номер сессии", async () => {
    const c = await setup(); const e = await getEpoch(c.db, c.tenantId);
    await revokeSessions(c.db, c.tenantId);
    expect(await getEpoch(c.db, c.tenantId)).toBe(e + 1);
    expect(await getEpoch(c.db, c.tenantB)).toBe(1);
  });
});
