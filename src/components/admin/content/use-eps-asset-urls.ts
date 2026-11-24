"use client";

import { useEffect, useMemo, useState } from "react";

import { buildResolveAssetUrl, collectEpsAssetPaths } from "@/lib/content/eps-assets";
import { signEpsAssetsAction } from "@/lib/content/question-actions";

/** Resolves `eps-asset:…` markers in draft preview fields via a batched admin sign action. */
export function useEpsAssetUrls(...texts: string[]) {
  const key = texts.join("\u0000");
  const paths = useMemo(() => collectEpsAssetPaths(...texts), [key]);
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!paths.length) {
      setUrls({});
      return;
    }
    let cancelled = false;
    void signEpsAssetsAction(paths).then((result) => {
      if (!cancelled && "ok" in result && result.ok) setUrls(result.urls);
    });
    return () => {
      cancelled = true;
    };
  }, [paths.join("|")]);

  return useMemo(() => (Object.keys(urls).length ? buildResolveAssetUrl(urls) : undefined), [urls]);
}