"use client";

import { useSyncExternalStore } from "react";

const unchanging = () => () => {};

/** False while server rendering and hydrating, then true. */
export function useMounted() {
  return useSyncExternalStore(unchanging, () => true, () => false);
}
