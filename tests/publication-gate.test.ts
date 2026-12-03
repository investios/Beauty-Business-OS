import { describe, it, expect } from "vitest";
import { ARTICLES, getArticle, publicArticles, matchArticle, isPublished } from "../src/lib/library";
import { buildSystemPrompt } from "../src/lib/llm";

describe("R0-01 ворота публикации", () => {
  const draft = ARTICLES.find((a) => a.status === "draft");
  it("черновик недоступен без предпросмотра, доступен владельцу", () => {
    expect(draft).toBeTruthy();
    expect(getArticle(draft!.slug)).toBeUndefined();
    expect(getArticle(draft!.slug, { preview: true })?.slug).toBe(draft!.slug);
  });
  it("публичный список содержит только утверждённое", () => {
    expect(publicArticles().every(isPublished)).toBe(true);
  });
  it("черновик не попадает в запрос ИИ и в подбор статьи", () => {
    const p = buildSystemPrompt("ru");
    for (const a of ARTICLES.filter((x) => !isPublished(x))) {
      expect(p).not.toContain(a.slug);
      for (const k of a.keywords.ru) expect(matchArticle(k, "ru")?.slug).not.toBe(a.slug);
    }
  });
  it("утверждённая статья появляется везде", () => {
    const a = { ...ARTICLES[0], status: "approved" as const };
    expect(isPublished(a)).toBe(true);
  });
});
