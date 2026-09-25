"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { SpotlightTour } from "@/components/student/tour/spotlight-tour";
import { TourWelcome } from "@/components/student/tour/tour-welcome";
import {
  markDashboardInvitationSeenAction,
  markDashboardTourCompletedAction,
  markDashboardTourDismissedAction,
  markDashboardTourStartedAction,
} from "@/lib/student/onboarding-actions";
import { patchLocalOnboarding, readLocalOnboarding } from "@/lib/student/onboarding-local";
import { studentRoutes } from "@/lib/constants/routes";
import {
  DASHBOARD_TOUR_VERSION,
  emptyOnboardingRecord,
  mergeOnboardingPreferRemote,
  shouldShowAutomaticInvitation,
  type StudentOnboardingRecord,
  type StudyActionKind,
} from "@/lib/student/tours/dashboard-tour";

type TourPhase = "idle" | "welcome" | "tour";

type OnboardingContextValue = {
  replayTour: (restoreFocusTo?: HTMLElement | null) => void;
};

type OnboardingLayerContextValue = {
  effectivePhase: TourPhase;
  tourSession: number;
  studyActionKind: StudyActionKind;
  restoreFocusTo: HTMLElement | null;
  startTour: () => void;
  dismiss: () => void;
  complete: () => void;
};

const OnboardingContext = createContext<OnboardingContextValue | null>(null);
const OnboardingLayerContext = createContext<OnboardingLayerContextValue | null>(null);
const REPLAY_FLAG = "eps-dashboard-tour-replay";

export function useStudentOnboarding() {
  const value = useContext(OnboardingContext);
  if (!value) {
    throw new Error("useStudentOnboarding must be used within StudentOnboardingProvider");
  }
  return value;
}

function useIsClient() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function readMergedRecord(userId: string, initialRecord: StudentOnboardingRecord | null) {
  if (typeof window === "undefined") {
    return initialRecord ?? emptyOnboardingRecord(userId);
  }
  return (
    mergeOnboardingPreferRemote(initialRecord, readLocalOnboarding(userId)) ??
    emptyOnboardingRecord(userId)
  );
}

type StudentOnboardingProviderProps = {
  userId: string;
  initialRecord: StudentOnboardingRecord | null;
  studyActionKind?: StudyActionKind;
  children: ReactNode;
};

/**
 * Owns tour phase/persistence. Overlay UI is rendered by {@link StudentOnboardingOverlays}
 * inside the student shell so it inherits `data-theme` + `--student-*` tokens.
 */
export function StudentOnboardingProvider({
  userId,
  initialRecord,
  studyActionKind = "explore",
  children,
}: StudentOnboardingProviderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isClient = useIsClient();
  const isDashboard =
    pathname === studentRoutes.dashboard ||
    pathname.startsWith(`${studentRoutes.dashboard}/`) ||
    pathname.startsWith("/dev/student-dashboard");

  const [phase, setPhase] = useState<TourPhase>("idle");
  const [tourSession, setTourSession] = useState(0);
  const [restoreFocusTo, setRestoreFocusTo] = useState<HTMLElement | null>(null);
  const [record, setRecord] = useState<StudentOnboardingRecord>(() =>
    readMergedRecord(userId, initialRecord),
  );
  const [activeUserId, setActiveUserId] = useState(userId);

  if (userId !== activeUserId) {
    setActiveUserId(userId);
    setRecord(readMergedRecord(userId, initialRecord));
    setPhase("idle");
  }

  const effectivePhase: TourPhase = isDashboard ? phase : "idle";

  const persistRemote = useCallback(
    async (kind: "seen" | "started" | "completed" | "dismissed") => {
      if (userId.startsWith("fixture-")) {
        return;
      }
      try {
        const action =
          kind === "seen"
            ? markDashboardInvitationSeenAction
            : kind === "started"
              ? markDashboardTourStartedAction
              : kind === "completed"
                ? markDashboardTourCompletedAction
                : markDashboardTourDismissedAction;
        await action(userId);
      } catch {
        // Local fallback already applied; never block the dashboard.
      }
    },
    [userId],
  );

  const applyLocal = useCallback(
    (patch: Partial<Omit<StudentOnboardingRecord, "userId">>) => {
      const next = patchLocalOnboarding(userId, {
        dashboardTourVersion: DASHBOARD_TOUR_VERSION,
        ...patch,
      });
      setRecord(next);
      return next;
    },
    [userId],
  );

  // Resume a manual replay after navigating to the dashboard.
  useEffect(() => {
    if (!isClient || !isDashboard) {
      return;
    }
    try {
      if (sessionStorage.getItem(REPLAY_FLAG) !== "1") {
        return;
      }
      sessionStorage.removeItem(REPLAY_FLAG);
    } catch {
      return;
    }
    const frame = requestAnimationFrame(() => {
      setTourSession((value) => value + 1);
      setPhase("tour");
    });
    return () => cancelAnimationFrame(frame);
  }, [isClient, isDashboard]);

  // First-visit welcome invitation after the dashboard is interactive.
  useEffect(() => {
    if (!isClient || !isDashboard) {
      return;
    }
    if (phase !== "idle") {
      return;
    }
    if (!shouldShowAutomaticInvitation(record)) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      if (hasBlockingDialog()) {
        return;
      }
      const now = new Date().toISOString();
      applyLocal({ invitationSeenAt: now });
      setPhase("welcome");
      void persistRemote("seen");
    });
    return () => cancelAnimationFrame(frame);
  }, [isClient, isDashboard, phase, record, applyLocal, persistRemote]);

  const dismiss = useCallback(() => {
    const now = new Date().toISOString();
    applyLocal({ invitationSeenAt: now, tourDismissedAt: now });
    void persistRemote("dismissed");
    setPhase("idle");
    setRestoreFocusTo(null);
  }, [applyLocal, persistRemote]);

  const complete = useCallback(() => {
    const now = new Date().toISOString();
    applyLocal({ invitationSeenAt: now, tourCompletedAt: now });
    void persistRemote("completed");
    setPhase("idle");
    setRestoreFocusTo(null);
  }, [applyLocal, persistRemote]);

  const startTour = useCallback(() => {
    const now = new Date().toISOString();
    applyLocal({ invitationSeenAt: now, tourStartedAt: now });
    void persistRemote("started");
    setTourSession((value) => value + 1);
    setPhase("tour");
  }, [applyLocal, persistRemote]);

  const replayTour = useCallback(
    (focusTarget?: HTMLElement | null) => {
      setRestoreFocusTo(focusTarget ?? null);
      if (!isDashboard) {
        try {
          sessionStorage.setItem(REPLAY_FLAG, "1");
        } catch {
          // Ignore; user can open the tour from the dashboard button after navigation.
        }
        router.push(studentRoutes.dashboard);
        return;
      }
      setTourSession((value) => value + 1);
      setPhase("tour");
    },
    [isDashboard, router],
  );

  const value = useMemo(() => ({ replayTour }), [replayTour]);
  const layerValue = useMemo(
    () => ({
      effectivePhase,
      tourSession,
      studyActionKind,
      restoreFocusTo,
      startTour,
      dismiss,
      complete,
    }),
    [
      effectivePhase,
      tourSession,
      studyActionKind,
      restoreFocusTo,
      startTour,
      dismiss,
      complete,
    ],
  );

  return (
    <OnboardingContext.Provider value={value}>
      <OnboardingLayerContext.Provider value={layerValue}>{children}</OnboardingLayerContext.Provider>
    </OnboardingContext.Provider>
  );
}

/** Renders welcome + spotlight tour inside the themed student shell. */
export function StudentOnboardingOverlays() {
  const layer = useContext(OnboardingLayerContext);
  if (!layer) {
    throw new Error("StudentOnboardingOverlays must be used within StudentOnboardingProvider");
  }

  const {
    effectivePhase,
    tourSession,
    studyActionKind,
    restoreFocusTo,
    startTour,
    dismiss,
    complete,
  } = layer;

  return (
    <>
      <TourWelcome
        open={effectivePhase === "welcome"}
        onStart={startTour}
        onSkip={dismiss}
        onClose={dismiss}
      />
      {effectivePhase === "tour" ? (
        <SpotlightTour
          key={tourSession}
          open
          studyActionKind={studyActionKind}
          restoreFocusTo={restoreFocusTo}
          onClose={(reason) => {
            if (reason === "finish") {
              complete();
              return;
            }
            dismiss();
          }}
        />
      ) : null}
    </>
  );
}

function hasBlockingDialog() {
  if (typeof document === "undefined") {
    return false;
  }
  return document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 0;
}
