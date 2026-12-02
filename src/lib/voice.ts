import { DEFAULT_TZ } from "./tz";
import type { Loc as Locale } from "./i18n";

/** Голос студии: имя ассистента, время суток, «в четверг, 4 декабря» и выбор варианта текста.
 *  Один клиент всегда получает один и тот же «характер» (вариант по номеру), разные клиенты разные. */
export const ASSISTANT: Record<Locale, string> = { ru: "Алиса", en: "Alice", uk: "Аліса" };

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
export const pickVariant = <T,>(items: T[], seed: string): T => items[hash(seed) % items.length];

const localeTag = (l: Locale) => (l === "uk" ? "uk-UA" : l === "ru" ? "ru-RU" : "en-IE");
const DAY_ON: Record<Locale, string[]> = { // 0 = воскресенье
  ru: ["в воскресенье", "в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу"],
  uk: ["у неділю", "у понеділок", "у вівторок", "у середу", "у четвер", "у п'ятницю", "у суботу"],
  en: ["on Sunday", "on Monday", "on Tuesday", "on Wednesday", "on Thursday", "on Friday", "on Saturday"],
};
const GREET: Record<Locale, [string, string, string]> = {
  ru: ["Доброе утро", "Добрый день", "Добрый вечер"],
  uk: ["Доброго ранку", "Добрий день", "Добрий вечір"],
  en: ["Good morning", "Good afternoon", "Good evening"],
};
const localHour = (ms: number, tz: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));

/** Приветствие по местному времени получателя */
export function greeting(nowMs: number, loc: Locale, tz = DEFAULT_TZ) {
  const h = localHour(nowMs, tz), g = GREET[loc];
  const part = h < 12 ? g[0] : h < 18 ? g[1] : g[2];
  return { part, partLc: loc === "en" ? part.toLowerCase() : part.charAt(0).toLowerCase() + part.slice(1) };
}

/** «в четверг», «4 декабря», «15:30» для времени записи */
export function visitParts(startMs: number, loc: Locale, tz = DEFAULT_TZ) {
  const wd = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(startMs)) + "T12:00:00Z").getUTCDay();
  return {
    on: DAY_ON[loc][wd],
    date: new Intl.DateTimeFormat(localeTag(loc), { timeZone: tz, day: "numeric", month: "long" }).format(new Date(startMs)),
    time: new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(startMs)),
  };
}
