import { Hero } from "@/components/public/hero";
import { HomeBenefits } from "@/components/public/home-benefits";
import { HomeClose } from "@/components/public/home-close";
import { HomeIntro } from "@/components/public/home-intro";
import { HomeStudy } from "@/components/public/home-study";
import { SubjectsPreview } from "@/components/public/subjects-preview";

export default function HomePage() {
  return (
    <>
      <HomeIntro />
      <Hero />
      <HomeBenefits />
      <HomeStudy />
      <SubjectsPreview />
      <HomeClose />
    </>
  );
}
