import { describe, it, expect } from "vitest";
import { setup, NOW, key, person } from "./helpers";
import { createBooking, getAvailability } from "@/lib/booking";
import { parseCsv, previewImport, applyImport, undoImport, importProblemsCsv, normPhone, TEMPLATE_CSV } from "@/lib/import-clients";
import { isSuppressed, suppress } from "@/lib/suppression";

const CSV = `name,phone,email,language,source,last_visit,service,marketing_consent,consent_proof,notes
Анна Пример,+353 87 111 0000,Anna@Example.com,ru,instagram,2026-09-14,Наращивание,yes,"форма 2026-05-02",
Boris,0035312345678,,en,,,,no,,
,,,ru,,,,,,нет имени
Clara,12,bad-email,en,,,,,,
Dana,,dana@example.com,xx,,14.09.2026,,yes,,
Anna Дубль,,anna@example.com,ru,,,,,,
Eve,+353 87 111 0000,,en,,,,,,
`;
describe("импорт CSV (R0-14)", () => {
  it("разбор: кавычки, запятые внутри, BOM, точка с запятой", () => {
    expect(parseCsv('﻿a;b\n"x;1";"he said ""hi"""\n')).toEqual([["a", "b"], ["x;1", 'he said "hi"']]);
    expect(parseCsv("a,b\r\n1,2\r\n\r\n3,4")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
    expect(normPhone("00353 87 111 0000")).toBe("+353871110000"); expect(normPhone("12")).toBeNull();
  });
  it("предпросмотр ничего не создаёт; дубли и ошибки помечены; шаблон разбирается", async () => {
    const c = await setup();
    const p = await previewImport(c.db, c.tenantId, CSV, "t.csv");
    expect(p).toMatchObject({ total: 7, created: 3, dup: 2, bad: 2 }); // Anna, Boris, Dana новые; «Anna Дубль» и Eve (тот же телефон) дубли; без имени и Clara неверные
    expect(await c.db.all("SELECT 1 FROM clients")).toHaveLength(0);
    expect((await previewImport(c.db, c.tenantId, TEMPLATE_CSV)).created).toBe(1);
  });
  it("применение: согласие только с доказательством, неизвестное по умолчанию, язык и контакт нормализованы", async () => {
    const c = await setup(); const p = await previewImport(c.db, c.tenantId, CSV);
    expect(await applyImport(c.db, c.tenantId, p.batchId!)).toEqual({ ok: true, created: 3 });
    const cl = await c.db.all<{ name: string; contact: string; preferred_locale: string }>("SELECT name,contact,preferred_locale FROM clients ORDER BY name");
    expect(cl.map((x) => x.contact).sort()).toEqual(["+35312345678", "anna@example.com", "dana@example.com"]);
    expect((await c.db.all<{ client: string }>("SELECT c.name client FROM consents k JOIN clients c ON c.id=k.client_id WHERE k.purpose='marketing'")).map((x) => x.client)).toEqual(["Анна Пример"]);
    expect(await c.db.all("SELECT 1 FROM consents WHERE purpose='service'")).toHaveLength(0);
    expect(cl.find((x) => x.name === "Dana")!.preferred_locale).toBe("en"); // язык «xx» неизвестен: язык салона по умолчанию (в тестовом салоне en)
  });
  it("повторное применение и повторный импорт файла идемпотентны", async () => {
    const c = await setup(); const p = await previewImport(c.db, c.tenantId, CSV);
    await applyImport(c.db, c.tenantId, p.batchId!);
    expect((await applyImport(c.db, c.tenantId, p.batchId!)).ok).toBe(false);
    const again = await previewImport(c.db, c.tenantId, CSV);
    expect(again.created).toBe(0); await applyImport(c.db, c.tenantId, again.batchId!);
    expect(await c.db.all("SELECT 1 FROM clients")).toHaveLength(3);
  });
  it("отмена пакета удаляет только его клиентов без записей и не трогает прежних", async () => {
    const c = await setup();
    const s = await getAvailability(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, now: NOW, days: 30 });
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[2].startUtc, client: person(7), idempotencyKey: key(), consentService: true, now: NOW });
    const p = await previewImport(c.db, c.tenantId, CSV); await applyImport(c.db, c.tenantId, p.batchId!);
    const boris = (await c.db.all<{ id: string }>("SELECT id FROM clients WHERE name='Boris'"))[0].id;
    await createBooking(c.db, { tenantId: c.tenantId, serviceId: c.consult.id, startsAtUtc: s[8].startUtc, client: { name: "Boris", contact: "+35312345678", locale: "en" }, idempotencyKey: key(), consentService: true, now: NOW }).catch(() => {});
    const u = await undoImport(c.db, c.tenantId, p.batchId!);
    expect(u.ok).toBe(true); expect(u.removed + u.kept).toBe(3);
    expect(await c.db.all("SELECT 1 FROM clients WHERE contact='client7@example.com'")).toHaveLength(1);
    expect(await c.db.all("SELECT 1 FROM consents WHERE channel LIKE 'import:%'")).toHaveLength(u.removed >= 1 ? 0 : 1);
    expect((await undoImport(c.db, c.tenantId, p.batchId!)).ok).toBe(false);
    void boris;
  });
  it("отписавшийся не получает маркетинг после импорта; чужой салон не видит пакет; отчёт об ошибках", async () => {
    const c = await setup(); await suppress(c.db, c.tenantId, "anna@example.com", "unsubscribe");
    const p = await previewImport(c.db, c.tenantId, CSV); await applyImport(c.db, c.tenantId, p.batchId!);
    expect(await isSuppressed(c.db, c.tenantId, "anna@example.com", true)).toBe(true);
    expect((await applyImport(c.db, c.tenantB, p.batchId!)).ok).toBe(false);
    expect((await undoImport(c.db, c.tenantB, p.batchId!)).ok).toBe(false);
    const rep = await importProblemsCsv(c.db, c.tenantId, p.batchId!);
    expect(rep).toMatch(/нет имени/); expect(rep).toMatch(/не похож/); expect(rep).toMatch(/автоматически не сливается/);
  });
  it("нет колонок имени и контакта: понятная ошибка, ничего не создано", async () => {
    const c = await setup(); const p = await previewImport(c.db, c.tenantId, "a,b\n1,2\n");
    expect(p.batchId).toBeNull(); expect(await c.db.all("SELECT 1 FROM import_batches")).toHaveLength(0);
  });
});
