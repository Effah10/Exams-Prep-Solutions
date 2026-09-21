"use client";

import { useEffect } from "react";

import { useStudentOnboarding } from "@/components/student/tour/onboarding-provider";

/** Dev-fixture helper: opens the spotlight tour after dashboard targets mount. */
export function FixtureTourStarter({ step = 0 }: { step?: number }) {
  const { replayTour } = useStudentOnboarding();

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      replayTour();
    });
    void step;
    return () => cancelAnimationFrame(frame);
  }, [replayTour, step]);

  return null;
}
