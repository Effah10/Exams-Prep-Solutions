import { Button } from "@/components/ui/button";
import { appConfig } from "@/lib/config";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

export function Hero() {
  return (
    <section className="bg-white">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
        <p className="text-sm font-medium text-sea-blue">{appConfig.organisation}</p>
        <h1 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          Prepare for WASSCE with focused practice and timed CBT mocks.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-muted">
          {appConfig.name} helps students practise objectives, review theory marking
          points, track weak topics and use AI support when their plan allows it.
        </p>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <Button href={authRoutes.register}>Start a {appConfig.trialDays}-day free trial</Button>
          <Button href={publicRoutes.pricing} variant="secondary">
            View pricing
          </Button>
        </div>
      </div>
    </section>
  );
}
