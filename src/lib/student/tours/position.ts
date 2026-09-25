export type Rect = {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
};

export type TourPlacement = "top" | "bottom" | "left" | "right";

export type TourCardLayout = {
  top: number;
  left: number;
  placement: TourPlacement;
  mode: "anchored" | "sheet";
  pointerOffset: number;
};

const CARD_WIDTH = 360;
const CARD_EST_HEIGHT = 280;
const GAP = 14;
const VIEWPORT_PAD = 12;

export function readTargetRect(el: Element): Rect {
  const box = el.getBoundingClientRect();
  return {
    top: box.top,
    left: box.left,
    width: box.width,
    height: box.height,
    bottom: box.bottom,
    right: box.right,
  };
}

export function expandRect(rect: Rect, pad: number): Rect {
  return {
    top: rect.top - pad,
    left: rect.left - pad,
    width: rect.width + pad * 2,
    height: rect.height + pad * 2,
    bottom: rect.bottom + pad,
    right: rect.right + pad,
  };
}

/** Prefer a painted target when several nodes share the same data-tour attribute. */
export function queryVisibleTourTarget(selector: string): HTMLElement | null {
  const nodes = document.querySelectorAll(selector);
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) {
      continue;
    }
    const box = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    if (box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none") {
      return node;
    }
  }
  return nodes[0] instanceof HTMLElement ? nodes[0] : null;
}

/**
 * Cap oversized section spotlights so the sheet and hole stay usable on phones.
 * Keeps the top of the target as the focus anchor.
 */
export function clampSpotlightRect(rect: Rect, viewportWidth: number, viewportHeight: number): Rect {
  const maxWidth = Math.min(rect.width, viewportWidth * 0.94);
  const maxHeight = Math.min(rect.height, viewportHeight * 0.36);
  const width = Math.max(48, maxWidth);
  const height = Math.max(40, maxHeight);
  const left = clamp(rect.left, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, viewportWidth - width - VIEWPORT_PAD));
  const top = clamp(rect.top, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, viewportHeight - height - VIEWPORT_PAD));
  return {
    top,
    left,
    width,
    height,
    bottom: top + height,
    right: left + width,
  };
}

/**
 * Prefer placements that keep the card off the target and inside the viewport.
 * Falls back to a bottom sheet on narrow viewports.
 */
export function computeTourCardLayout(
  target: Rect,
  options: {
    viewportWidth: number;
    viewportHeight: number;
    cardWidth?: number;
    cardHeight?: number;
    topChrome?: number;
    preferred?: TourPlacement;
  },
): TourCardLayout {
  const cardWidth = Math.min(options.cardWidth ?? CARD_WIDTH, options.viewportWidth - VIEWPORT_PAD * 2);
  const cardHeight = options.cardHeight ?? CARD_EST_HEIGHT;
  const topChrome = options.topChrome ?? 0;
  const vw = options.viewportWidth;
  const vh = options.viewportHeight;

  if (vw < 640) {
    return {
      top: 0,
      left: 0,
      placement: "bottom",
      mode: "sheet",
      pointerOffset: 0,
    };
  }

  const candidates: TourPlacement[] = options.preferred
    ? [options.preferred, "bottom", "top", "right", "left"]
    : ["bottom", "top", "right", "left"];

  for (const placement of candidates) {
    const layout = placeCard(target, placement, cardWidth, cardHeight, vw, vh, topChrome);
    if (layout) {
      return layout;
    }
  }

  // Last resort: clamp near bottom of viewport without covering the whole target.
  const left = clamp(target.left + target.width / 2 - cardWidth / 2, VIEWPORT_PAD, vw - cardWidth - VIEWPORT_PAD);
  const top = clamp(vh - cardHeight - VIEWPORT_PAD, topChrome + VIEWPORT_PAD, vh - cardHeight - VIEWPORT_PAD);
  return {
    top,
    left,
    placement: "top",
    mode: "anchored",
    pointerOffset: clamp(target.left + target.width / 2 - left, 24, cardWidth - 24),
  };
}

function placeCard(
  target: Rect,
  placement: TourPlacement,
  cardWidth: number,
  cardHeight: number,
  vw: number,
  vh: number,
  topChrome: number,
): TourCardLayout | null {
  let top = 0;
  let left = 0;

  if (placement === "bottom") {
    top = target.bottom + GAP;
    left = target.left + target.width / 2 - cardWidth / 2;
  } else if (placement === "top") {
    top = target.top - cardHeight - GAP;
    left = target.left + target.width / 2 - cardWidth / 2;
  } else if (placement === "right") {
    top = target.top + target.height / 2 - cardHeight / 2;
    left = target.right + GAP;
  } else {
    top = target.top + target.height / 2 - cardHeight / 2;
    left = target.left - cardWidth - GAP;
  }

  left = clamp(left, VIEWPORT_PAD, vw - cardWidth - VIEWPORT_PAD);
  top = clamp(top, topChrome + VIEWPORT_PAD, vh - cardHeight - VIEWPORT_PAD);

  const overlapsTarget =
    left < target.right &&
    left + cardWidth > target.left &&
    top < target.bottom &&
    top + cardHeight > target.top;

  // Allow slight overlap on cramped desktops; reject heavy coverage.
  const coverage =
    (Math.min(left + cardWidth, target.right) - Math.max(left, target.left)) *
    (Math.min(top + cardHeight, target.bottom) - Math.max(top, target.top));
  const targetArea = Math.max(1, target.width * target.height);
  if (overlapsTarget && coverage / targetArea > 0.45) {
    return null;
  }

  // Ensure the placement still has room on the preferred side.
  if (placement === "bottom" && target.bottom + GAP + 80 > vh) {
    return null;
  }
  if (placement === "top" && target.top - GAP - 80 < topChrome) {
    return null;
  }
  if (placement === "right" && target.right + GAP + 120 > vw) {
    return null;
  }
  if (placement === "left" && target.left - GAP - 120 < 0) {
    return null;
  }

  const anchorX = target.left + target.width / 2;
  const anchorY = target.top + target.height / 2;
  let pointerOffset = 0;
  if (placement === "top" || placement === "bottom") {
    pointerOffset = clamp(anchorX - left, 24, cardWidth - 24);
  } else {
    pointerOffset = clamp(anchorY - top, 24, cardHeight - 24);
  }

  return { top, left, placement, mode: "anchored", pointerOffset };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function scrollMarginsForStudentChrome(
  sidebarWidth: number,
  topbarHeight: number,
  bottomNavHeight = 0,
) {
  return {
    top: topbarHeight + 16,
    left: sidebarWidth + 16,
    bottom: bottomNavHeight + 24,
    right: 16,
  };
}
