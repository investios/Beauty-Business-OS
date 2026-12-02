import { describe, it, expect } from "vitest";
import { render, type MsgKind } from "../src/lib/lifecycle-templates";
import { greeting, pickVariant, visitParts } from "../src/lib/voice";

const KINDS: MsgKind[] = ["booking_confirmation", "reminder_2d", "reminder_24h", "reminder_morning", "reminder_1h", "followup", "review_request", "rebook", "referral_invite"];
const VARS = { name: "Анна", salon: "MK", service: "Консультация", when: "чт, 4 дек., 15:30", manageUrl: "https://x.dev/ru/manage/a?token=b", refUrl: "https://x.dev/ru?ref=ABC", bookUrl: "https://x.dev/ru",
  part: "Добрый вечер", partLc: "добрый вечер", on: "в четверг", date: "4 декабря", time: "15:30", master: "Мила", master_gen: "Милы", master_dat: "Миле", master_ins: "Милой" };
const SOLICIT = /(хотите ли|не хотите|желаете|would you like|do you want|хочете ли|бажаєте)/i;
const BANNED = /(уважаем|напоминаем вам|благодарим за обращение|ваша заявка принята|обращайтесь)/i;

describe("голос студии (утверждён владельцем 2026-12-02)", () => {
  it("во всех сообщениях и вариантах нет вопросов «хотите ли…?», штампов и незаполненных полей", () => {
    for (const k of KINDS) for (const l of ["ru", "en", "uk"] as const) for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
      const m = render(k, l, { ...VARS }, seed);
      const all = `${m.subject}\n${m.body}`;
      expect(all, `${k}/${l}`).not.toMatch(SOLICIT); expect(all, `${k}/${l}`).not.toMatch(BANNED);
      expect(all, `${k}/${l}`).not.toMatch(/[{}]/); expect(m.subject.length).toBeGreaterThan(3);
    }
  });
  it("у каждого сообщения два варианта, а один и тот же клиент всегда получает один и тот же", () => {
    for (const k of KINDS) {
      const seen = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((s) => render(k, "ru", { ...VARS }, s).body));
      expect(seen.size, k).toBe(2);
      expect(render(k, "ru", { ...VARS }, "client-1").body).toBe(render(k, "ru", { ...VARS }, "client-1").body);
    }
    expect(pickVariant(["x", "y"], "s")).toBe(pickVariant(["x", "y"], "s"));
  });
  it("напоминания и подтверждение называют день, число и время; в письме ссылка стоит строкой для кнопки", () => {
    const m = render("booking_confirmation", "ru", { ...VARS }, "a");
    expect(m.subject + m.body).toMatch(/четверг/); expect(m.body).toContain("15:30"); expect(m.body).toMatch(/Перенести или отменить: https/);
    expect(render("reminder_24h", "ru", { ...VARS }, "a").body).toContain("15:30");
  });
  it("время суток и «в четверг, 4 декабря, 15:30» считаются по времени Дублина", () => {
    const thu = Date.UTC(2026, 11, 3, 15, 30); // 3 дек 2026, четверг 15:30 UTC (зимой UTC = Дублин)
    expect(visitParts(thu, "ru")).toEqual({ on: "в четверг", date: "3 декабря", time: "15:30" });
    expect(visitParts(thu, "en").on).toBe("on Thursday");
    expect(greeting(Date.UTC(2026, 11, 3, 8, 0), "ru").part).toBe("Доброе утро");
    expect(greeting(Date.UTC(2026, 11, 3, 13, 0), "ru").part).toBe("Добрый день");
    expect(greeting(Date.UTC(2026, 11, 3, 19, 0), "uk").part).toBe("Добрий вечір");
  });
});
