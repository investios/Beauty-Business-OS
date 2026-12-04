import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isLoc } from "@/lib/i18n";
import { altFor, robotsFor } from "@/lib/seo";
import { POLICY } from "@/lib/privacy-policy";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params; if (!isLoc(locale)) return {};
  return { title: POLICY[locale].title, description: POLICY[locale].intro.slice(0, 160), alternates: altFor(locale, "/privacy"), robots: robotsFor(true) };
}
export default async function Privacy({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLoc(locale)) notFound();
  const p = POLICY[locale];
  return (
    <div className="pg"><div className="wrap narrow">
      <div className="pg-head"><h1>{p.title}</h1><p className="hint">{p.updated}</p><p className="lead">{p.intro}</p></div>
      <div style={{ display: "grid", gap: 28 }}>
        {p.sections.map((s) => (
          <section key={s.h}>
            <h2 style={{ fontSize: "clamp(20px, 4.5vw, 26px)", marginBottom: 10 }}>{s.h}</h2>
            {s.p?.map((t, i) => <p key={i} style={{ marginBottom: 10 }}>{t}</p>)}
            {s.li && <ul className="plain-list">{s.li.map((t, i) => <li key={i}><span>{t}</span></li>)}</ul>}
          </section>
        ))}
      </div>
    </div></div>
  );
}
