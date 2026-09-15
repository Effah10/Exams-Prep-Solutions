import { BrandSpinner } from "@/components/public/brand-spinner";

/**
 * Route-level loading state for the public marketing site (home, how it works,
 * subjects, pricing, FAQs, contact).
 *
 * Rendered as a fixed, fully opaque, full-viewport overlay (above the sticky
 * header, which sits at z-index 40) so a page that is still resolving reads as
 * a blank screen carrying only the brand mark, rather than a bare spinner
 * wedged between an already-painted header and footer.
 *
 * Layout uses Tailwind utility classes rather than a CSS module on purpose:
 * this backs a Suspense fallback that can mount before its own route-segment
 * CSS chunk has loaded, and a scoped module class would briefly render
 * unstyled. Utility classes ship in the global stylesheet, so they are already
 * available the instant this paints.
 */
export default function PublicLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-[#f6f1e8] p-6"
    >
      <BrandSpinner size="lg" eager />
      <div className="flex flex-col items-center gap-1.5 text-center">
        <p className="m-0 text-xl font-extrabold tracking-tight text-[#01357b] sm:text-2xl">
          Exam Prep Solutions
        </p>
        <p className="m-0 text-sm font-semibold text-[#5b7a9c]">Learn today, lead tomorrow</p>
      </div>
    </div>
  );
}
