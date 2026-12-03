import { describe, it, expect, afterEach } from "vitest";
import { createSqlite } from "@/lib/db";
import { outboundBlock, setTenantPaused, gateTransport } from "@/lib/outbound-gate";
import { MockTransport, type MessageTransport } from "@/lib/transport";

const live: MessageTransport = { name: "resend", send: async () => ({ status: "sent", transport: "resend" }) };
afterEach(() => { for (const k of ["OUTBOUND_KILL_SWITCH", "OUTBOUND_ALLOW_CONSENTED", "OUTBOUND_TEST_TG_ALLOWLIST"]) delete process.env[k]; });

describe("единый outbound gate (R0-04)", () => {
  it("глобальный выключатель блокирует все каналы", async () => {
    const db = await createSqlite(":memory:"); process.env.OUTBOUND_KILL_SWITCH = "1";
    expect(await outboundBlock(db, "t", "email", "a@b.co")).toBe("kill_switch_global");
    expect(await outboundBlock(db, "t", "telegram", "123456")).toBe("kill_switch_global");
  });
  it("выключатель салона действует только на него и снимается", async () => {
    const db = await createSqlite(":memory:");
    await setTenantPaused(db, "t1", true, "тест", new Date().toISOString());
    expect(await outboundBlock(db, "t1", "email", "a@b.co")).toBe("kill_switch_tenant");
    expect(await outboundBlock(db, "t2", "email", "a@b.co")).toBeNull();
    await setTenantPaused(db, "t1", false, "", new Date().toISOString());
    expect(await outboundBlock(db, "t1", "email", "a@b.co")).toBeNull();
  });
  it("невалидный адрес и id блокируются", async () => {
    const db = await createSqlite(":memory:"); process.env.OUTBOUND_ALLOW_CONSENTED = "true";
    for (const bad of ["", "no-at", "a@b", "a b@c.co", "a@b.co,c@d.co"]) expect(await outboundBlock(db, "t", "email", bad)).toBe("invalid_email");
    expect(await outboundBlock(db, "t", "telegram", "abc")).toBe("invalid_telegram_id");
  });
  it("Telegram вне тестового списка не уходит, пока не включён пилотный режим", async () => {
    const db = await createSqlite(":memory:");
    expect(await outboundBlock(db, "t", "telegram", "123456")).toBe("recipient_not_in_test_list");
    process.env.OUTBOUND_TEST_TG_ALLOWLIST = "123456"; expect(await outboundBlock(db, "t", "telegram", "123456")).toBeNull();
    expect(await outboundBlock(db, "t", "telegram", "999999")).toBe("recipient_not_in_test_list");
  });
  it("новые каналы закрыты по умолчанию", async () => {
    const db = await createSqlite(":memory:");
    for (const ch of ["instagram", "messenger", "whatsapp"]) expect(await outboundBlock(db, "t", ch, "1234567")).toBe("channel_not_supported");
  });
  it("gateTransport подменяет живой транспорт имитацией", async () => {
    const db = await createSqlite(":memory:"); process.env.OUTBOUND_KILL_SWITCH = "1";
    const r = await gateTransport(db, "t", "email", "a@b.co", { transport: live });
    expect(r.transport.name).toBe("mock");
    expect(await r.transport.send({} as never)).toMatchObject({ status: "simulated", blockedBy: "kill_switch_global" });
    expect((await gateTransport(db, "t", "email", "a@b.co", { transport: new MockTransport() })).transport.name).toBe("mock");
  });
});
