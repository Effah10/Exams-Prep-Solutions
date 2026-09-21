import assert from "node:assert/strict";
import test from "node:test";

import {
  emptyOnboardingRecord,
  mergeOnboardingPreferRemote,
  shouldShowAutomaticInvitation,
} from "./tours/dashboard-tour.ts";
import { computeTourCardLayout } from "./tours/position.ts";

test("unseen students receive an automatic invitation once", () => {
  assert.equal(shouldShowAutomaticInvitation(null), true);
  assert.equal(shouldShowAutomaticInvitation(emptyOnboardingRecord("u1")), true);
});

test("seen, completed or dismissed tours do not auto-reopen", () => {
  assert.equal(
    shouldShowAutomaticInvitation({
      ...emptyOnboardingRecord("u1"),
      invitationSeenAt: "2026-01-01T00:00:00.000Z",
    }),
    false,
  );
  assert.equal(
    shouldShowAutomaticInvitation({
      ...emptyOnboardingRecord("u1"),
      tourCompletedAt: "2026-01-01T00:00:00.000Z",
    }),
    false,
  );
  assert.equal(
    shouldShowAutomaticInvitation({
      ...emptyOnboardingRecord("u1"),
      tourDismissedAt: "2026-01-01T00:00:00.000Z",
    }),
    false,
  );
});

test("tour version alone does not force another invitation", () => {
  assert.equal(
    shouldShowAutomaticInvitation({
      ...emptyOnboardingRecord("u1"),
      dashboardTourVersion: "dashboard-v9",
      invitationSeenAt: "2026-01-01T00:00:00.000Z",
    }),
    false,
  );
});

test("merge prefers the later timestamps across remote and local", () => {
  const remote = {
    ...emptyOnboardingRecord("u1"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
  };
  const local = {
    ...emptyOnboardingRecord("u1"),
    invitationSeenAt: "2026-02-01T00:00:00.000Z",
    tourDismissedAt: "2026-02-01T00:00:00.000Z",
  };
  const merged = mergeOnboardingPreferRemote(remote, local);
  assert.equal(merged?.invitationSeenAt, "2026-02-01T00:00:00.000Z");
  assert.equal(merged?.tourDismissedAt, "2026-02-01T00:00:00.000Z");
});

test("tour card switches to a bottom sheet on narrow viewports", () => {
  const layout = computeTourCardLayout(
    { top: 80, left: 20, width: 300, height: 120, bottom: 200, right: 320 },
    { viewportWidth: 390, viewportHeight: 844 },
  );
  assert.equal(layout.mode, "sheet");
});

test("tour card stays anchored on desktop when space allows", () => {
  const layout = computeTourCardLayout(
    { top: 120, left: 280, width: 420, height: 160, bottom: 280, right: 700 },
    { viewportWidth: 1366, viewportHeight: 768, topChrome: 64 },
  );
  assert.equal(layout.mode, "anchored");
  assert.ok(layout.left >= 0);
  assert.ok(layout.top >= 64);
});
