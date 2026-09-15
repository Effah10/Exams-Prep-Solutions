import Image from "next/image";
import Link from "next/link";

import { appConfig } from "@/lib/config";
import { cn } from "@/utils/cn";

/**
 * Official artwork, preserved untouched:
 * - exam-prep-solutions-logo.png / exam-prep-solutions-logo-trimmed.png (square lockup)
 * - exam-prep-solutions-horizontal-source.jpg / exam-prep-solutions-emblem-source.jpg
 *   (refined attachments exactly as supplied, before background removal)
 *
 * The two paths below are processed copies with a real alpha channel (the source
 * files are JPEGs with a baked white/checkerboard or solid black background and
 * cannot be transparent on their own), trimmed to their visible bounds.
 */
const HORIZONTAL_LOGO_PATH = "/brand/exam-prep-solutions-logo-horizontal.png";
const HORIZONTAL_LOGO_RATIO = 900 / 288;

const EMBLEM_PATH = "/brand/exam-prep-solutions-emblem.png";
const EMBLEM_RATIO = 640 / 576;

type BrandLogoProps = {
  href?: string | null;
  /**
   * "horizontal" – full wordmark + emblem lockup, for the desktop header and footer.
   * "emblem" – compact mark only, paired with a short text lockup on mobile.
   */
  variant?: "horizontal" | "emblem";
  className?: string;
  /** Rendered width in pixels; height is derived from the asset's real aspect ratio. */
  width?: number;
  /**
   * Load the artwork immediately instead of lazily. Used for header/footer
   * lockups, either of which can be the LCP element depending on viewport.
   * `loading="eager"` is preferred over `preload` for exactly that case.
   */
  eager?: boolean;
};

export function BrandLogo({
  href = "/",
  variant = "horizontal",
  className,
  width,
  eager,
}: BrandLogoProps) {
  const isEmblem = variant === "emblem";
  const ratio = isEmblem ? EMBLEM_RATIO : HORIZONTAL_LOGO_RATIO;
  const renderWidth = width ?? (isEmblem ? 40 : 200);
  const renderHeight = Math.round(renderWidth / ratio);

  const content = (
    <Image
      src={isEmblem ? EMBLEM_PATH : HORIZONTAL_LOGO_PATH}
      alt={isEmblem ? `${appConfig.shortName} emblem` : appConfig.name}
      width={renderWidth}
      height={renderHeight}
      loading={eager ? "eager" : undefined}
      /* `w-auto` would resolve to whichever srcset bitmap the browser picks, so the
         rendered width is pinned and the height follows the aspect ratio. */
      className="h-auto"
      style={{ width: `${renderWidth}px` }}
    />
  );

  const classes = cn(
    "inline-flex shrink-0 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#01357B]",
    className,
  );

  if (!href) {
    return <div className={classes}>{content}</div>;
  }

  return (
    <Link href={href} className={classes} aria-label={appConfig.name}>
      {content}
    </Link>
  );
}
