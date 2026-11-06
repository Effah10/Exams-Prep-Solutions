/**
 * Keeps the shared top navigation progress bar visible after the URL has
 * updated, until the destination screen says its content is readable.
 */

const HOLD_EVENT = "eps-navigation-hold";
const RELEASE_EVENT = "eps-navigation-release";

const holds = new Set<string>();

function emit() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(holds.size > 0 ? HOLD_EVENT : RELEASE_EVENT));
}

export function holdNavigationProgress(reason: string) {
  if (!reason) return;
  holds.add(reason);
  emit();
}

export function releaseNavigationProgress(reason: string) {
  if (!reason) return;
  holds.delete(reason);
  emit();
}

export function clearNavigationProgressHolds() {
  holds.clear();
  emit();
}

export function subscribeNavigationHold(onChange: (active: boolean) => void) {
  function sync() {
    onChange(holds.size > 0);
  }
  function onHold() {
    onChange(true);
  }
  function onRelease() {
    onChange(holds.size > 0);
  }
  sync();
  window.addEventListener(HOLD_EVENT, onHold);
  window.addEventListener(RELEASE_EVENT, onRelease);
  return () => {
    window.removeEventListener(HOLD_EVENT, onHold);
    window.removeEventListener(RELEASE_EVENT, onRelease);
  };
}

export const NAVIGATION_HOLD_EVENTS = { HOLD_EVENT, RELEASE_EVENT } as const;
