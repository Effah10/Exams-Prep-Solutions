import { Card } from "@/components/ui/card";

const features = [
  {
    title: "CBT mock exams",
    description: "Timed mocks with server-side scoring and a review screen after submission.",
  },
  {
    title: "Practice by topic",
    description: "Work through objective and theory questions from the subjects you need.",
  },
  {
    title: "Progress tracking",
    description: "See subject and topic performance so weak areas are easy to return to.",
  },
  {
    title: "AI learning support",
    description: "Explanations and mock feedback are planned as a metered, server-side feature.",
  },
];

export function FeatureList() {
  return (
    <section aria-labelledby="features-heading" className="mx-auto max-w-6xl px-4 py-10">
      <h2 id="features-heading" className="text-xl font-semibold text-foreground">
        What students will use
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
