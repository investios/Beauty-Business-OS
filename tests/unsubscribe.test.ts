import { describe, it, expect } from "vitest";
import { setup } from "./helpers";
import { makeUnsubToken, readUnsubToken, applyUnsubscribe } from "@/lib/unsubscribe";
import { isSuppressed } from "@/lib/suppression";

describe("R0-06 отписка по ссылке из письма", () => {
  it("подписанный токен: подделка и чужая подпись отклоняются", () => {
    const t = makeUnsubToken("t1", "A@x.com");
    expect(readUnsubToken(t)).toEqual({ tenantId: "t1", contact: "a@x.com" });
    const [b, s] = t.split(".");
    const fake = Buffer.from(JSON.stringify({ t: "t1", c: "other@x.com" })).toString("base64url");
    expect(readUnsubToken(`${fake}.${s}`)).toBeNull();
    expect(readUnsubToken(`${b}.xxxx`)).toBeNull();
    expect(readUnsubToken("мусор")).toBeNull();
  });
  it("отписка останавливает маркетинг, но не служебные письма", async () => {
    const c = await setup();
    expect(await applyUnsubscribe(c.db, makeUnsubToken(c.tenantId, "Client@Example.com"))).toBe(true);
    expect(await isSuppressed(c.db, c.tenantId, "client@example.com", true)).toBe(true);
    expect(await isSuppressed(c.db, c.tenantId, "client@example.com", false)).toBe(false);
    expect(await isSuppressed(c.db, c.tenantB, "client@example.com", true)).toBe(false);
    expect(await applyUnsubscribe(c.db, "битый")).toBe(false);
  });
  it("повторная отписка безопасна", async () => {
    const c = await setup(); const t = makeUnsubToken(c.tenantId, "a@x.com");
    expect(await applyUnsubscribe(c.db, t)).toBe(true); expect(await applyUnsubscribe(c.db, t)).toBe(true);
  });
});
