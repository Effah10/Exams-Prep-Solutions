import { notFound } from "next/navigation";

import { allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { RichContent } from "@/components/content/rich-content";
import { MATH_SAMPLES } from "@/lib/content/math-samples";
import { richTextToPlain } from "@/lib/content/rich-text";

/** Development-only view of the shared content renderer against labelled local maths fixtures. */
export default async function DevRichContentPage({ searchParams }: { searchParams: Promise<{ theme?: string }> }) {
  if (!allowDevFixtures()) notFound();
  const { theme } = await searchParams;
  const dark = theme === "dark";

  return (
    <main
      style={{
        minHeight: "100vh",
        padding: "1.5rem",
        background: dark ? "#0f172a" : "#f8fafc",
        color: dark ? "#e2e8f0" : "#0f172a",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <h1 style={{ fontSize: "1.25rem", fontWeight: 700 }}>Shared content renderer — local fixtures</h1>
      <p style={{ margin: "0.4rem 0 1.2rem", fontSize: "0.875rem", opacity: 0.8 }}>
        These samples were written locally for renderer checks. They are not client-supplied questions.
      </p>
      <div style={{ display: "grid", gap: "0.75rem", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 22rem), 1fr))" }}>
        {MATH_SAMPLES.map((sample) => (
          <section
            key={sample.id}
            data-sample={sample.id}
            style={{
              padding: "0.85rem",
              border: `1px solid ${dark ? "#334155" : "#e2e8f0"}`,
              borderRadius: "0.75rem",
              background: dark ? "#111c33" : "#fff",
            }}
          >
            <p style={{ margin: 0, fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", opacity: 0.65 }}>
              {sample.group} · {sample.id}
            </p>
            <pre style={{ margin: "0.4rem 0", fontSize: "0.75rem", whiteSpace: "pre-wrap", opacity: 0.75 }}>{sample.source}</pre>
            <div data-rendered style={{ fontSize: "1.05rem", lineHeight: 1.55 }}>
              <RichContent source={sample.source} />
            </div>
            <p style={{ margin: "0.4rem 0 0", fontSize: "0.75rem", opacity: 0.7 }}>Preview text: {richTextToPlain(sample.source)}</p>
          </section>
        ))}
      </div>
    </main>
  );
}
