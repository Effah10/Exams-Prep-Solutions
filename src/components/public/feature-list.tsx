import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/card";

export async function FeatureList() {
  const t = await getTranslations("home.features");
  const features = [
    { title: t("cbtTitle"), description: t("cbtBody") },
    { title: t("topicTitle"), description: t("topicBody") },
    { title: t("progressTitle"), description: t("progressBody") },
    { title: t("aiTitle"), description: t("aiBody") },
  ];

  return (
    <section aria-labelledby="features-heading" className="mx-auto max-w-6xl px-4 py-10">
      <h2 id="features-heading" className="text-xl font-semibold text-foreground">
        {t("title")}
      </h2>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {features.map((feature) => (
          <Card key={feature.title} as="article">
            <h3 className="text-base font-semibold text-foreground">{feature.title}</h3>
            <p className="mt-2 text-sm leading-6 text-muted">{feature.description}</p>
          </Card>
        ))}
      </div>
    </section>
  );
}
