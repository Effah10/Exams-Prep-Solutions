import { FeatureList } from "@/components/public/feature-list";
import { Hero } from "@/components/public/hero";
import { SubjectsPreview } from "@/components/public/subjects-preview";

export default function HomePage() {
  return (
    <>
      <Hero />
      <FeatureList />
      <SubjectsPreview />
    </>
  );
}
