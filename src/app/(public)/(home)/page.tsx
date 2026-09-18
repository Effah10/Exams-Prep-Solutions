import { Hero } from "@/components/public/hero";
import { HomeBenefits } from "@/components/public/home-benefits";
import { HomeClose } from "@/components/public/home-close";
import { HomeIntro } from "@/components/public/home-intro";
import { HomeStudy } from "@/components/public/home-study";
import { SubjectsPreview } from "@/components/public/subjects-preview";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { getOptionalAuth } from "@/lib/auth/require-user";

export default async function HomePage() {
  const auth = await getOptionalAuth();
  const signedInHref = auth?.profile.isActive ? getPostAuthPath(auth.profile.role) : undefined;

  return (
    <>
      <HomeIntro />
      <Hero />
      <HomeBenefits />
      <HomeStudy />
      <SubjectsPreview />
      <HomeClose signedInHref={signedInHref} />
    </>
  );
}
