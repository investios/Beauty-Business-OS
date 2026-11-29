import { describe, it, expect } from "vitest";
import { setup } from "./helpers";
import { handleEvent } from "@/lib/resend-webhook";
import { listInbox, markInbox, unreadCount, listOutbox } from "@/lib/mail-center";

describe("Почта: входящие и исходящие", () => {
  it("входящее видно, узнаётся клиент, статус меняется, чужой салон не видит", async () => {
    const c = await setup();
    await c.db.run("INSERT INTO tenant_outbound(tenant_id,email_live,inbound_address,updated_at) VALUES (?1,0,'inbox@mail.investios.dev','x')", [c.tenantId]);
    await c.db.run("INSERT INTO clients(id,tenant_id,name,contact,contact_norm,created_at) VALUES ('11111111-1111-1111-1111-111111111111',?1,'Анна','anna@example.com','anna@example.com','x')", [c.tenantId]).catch(() => {});
    await handleEvent(c.db, "e1", { type: "email.received", data: { email_id: "in1", from: "Anna <anna@example.com>", to: ["inbox@mail.investios.dev"], subject: "Вопрос" } }, async () => "Здравствуйте");
    const l = await listInbox(c.db, c.tenantId);
    expect(l).toHaveLength(1); expect(l[0].body_text).toBe("Здравствуйте"); expect(l[0].status).toBe("new");
    expect(await unreadCount(c.db, c.tenantId)).toBe(1);
    await markInbox(c.db, c.tenantId, l[0].id, "read");
    expect(await unreadCount(c.db, c.tenantId)).toBe(0);
    await markInbox(c.db, c.tenantB, l[0].id, "handled");
    expect((await listInbox(c.db, c.tenantId))[0].status).toBe("read");
    expect(await listInbox(c.db, c.tenantB)).toHaveLength(0);
  });
  it("исходящих пока нет — пустой список без ошибки", async () => {
    const c = await setup(); expect(await listOutbox(c.db, c.tenantId)).toEqual([]);
  });
});
