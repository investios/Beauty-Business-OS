import { describe, it, expect } from "vitest";
import { extractLinks } from "../src/lib/links";

describe("кнопки вместо длинных ссылок", () => {
  it("алерт мастеру: подпись из начала строки, адрес уходит из текста", () => {
    const e = extractLinks("Клиент записался.\n\nУслуга: Наращивание\n\nОткрыть запись: https://x.dev/owner/appointments/3f2a-1111-2222");
    expect(e.links).toEqual([{ label: "Открыть запись", url: "https://x.dev/owner/appointments/3f2a-1111-2222" }]);
    expect(e.text).not.toContain("https://");
    expect(e.html).toContain('<a href="https://x.dev/owner/appointments/3f2a-1111-2222"');
    expect(e.html).toContain(">Открыть запись</a>");
  });
  it("ссылка клиента: управление записью и ссылка для друзей получают понятные подписи на языке письма", () => {
    const m = extractLinks("Здравствуйте, Анна!\n\nПеренести или отменить можно по ссылке, она личная и работает только для вас: https://x.dev/ru/manage/abc?token=veryLongTokenValue123\n\nДо встречи");
    expect(m.links[0].label).toBe("Перенести или отменить");
    expect(m.text).toContain("Перенести или отменить можно по ссылке");
    expect(m.text).not.toContain("token=");
    expect(extractLinks("Hello,\n\nYour link: https://x.dev/en?ref=ABC12").links[0].label).toBe("My link for friends");
    expect(extractLinks("Привіт\n\nВаше: https://x.dev/uk/manage/abc?token=1").links[0].label).toBe("Перенести або скасувати");
  });
  it("экранирует HTML и не трогает письма без ссылок", () => {
    const e = extractLinks("<b>hi</b> & bye");
    expect(e.links).toHaveLength(0);
    expect(e.html).toContain("&lt;b&gt;hi&lt;/b&gt; &amp; bye");
  });
});
