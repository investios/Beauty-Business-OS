import { describe, it, expect } from "vitest";
import { createSqlite } from "@/lib/db";
import { claimSend, deferSend, backoffMs, isTransientError, LEASE_MS } from "@/lib/send-lease";

const T0 = Date.parse("2026-11-09T08:00:00Z");
describe("send leases (R0-05)", () => {
  it("второй параллельный запуск не получает ту же задачу", async () => {
    const db = await createSqlite(":memory:");
    const [a, b] = await Promise.all([claimSend(db, "n1", T0), claimSend(db, "n1", T0)]);
    expect([a, b].filter(Boolean).length).toBe(1);
  });
  it("просроченную занятость можно перехватить, счётчик попыток растёт", async () => {
    const db = await createSqlite(":memory:");
    expect((await claimSend(db, "n2", T0))!.attempt).toBe(1);
    expect(await claimSend(db, "n2", T0 + 1000)).toBeNull();
    expect((await claimSend(db, "n2", T0 + LEASE_MS + 1000))!.attempt).toBe(2);
  });
  it("после временного сбоя ждём по нарастающей паузе", async () => {
    const db = await createSqlite(":memory:");
    const l = (await claimSend(db, "n3", T0))!;
    await deferSend(db, "n3", T0, l.attempt);
    expect(await claimSend(db, "n3", T0 + 30_000)).toBeNull();
    expect((await claimSend(db, "n3", T0 + backoffMs(1) + 1000))!.attempt).toBe(2);
    expect(backoffMs(1)).toBe(60_000); expect(backoffMs(4)).toBe(8 * 60_000); expect(backoffMs(20)).toBe(30 * 60_000);
  });
  it("временные и постоянные ошибки различаются", () => {
    for (const e of ["resend_network", "resend_429", "resend_503", "telegram_429", "telegram_502", "telegram_network"]) expect(isTransientError(e)).toBe(true);
    for (const e of ["resend_422", "resend_403", "blocked_by_user", "telegram_error", undefined]) expect(isTransientError(e)).toBe(false);
  });
});
