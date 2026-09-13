import { LoadingState } from "@/components/feedback/loading-state";

export default function Loading() {
  return (
    <main id="main-content" tabIndex={-1}>
      <LoadingState />
    </main>
  );
}
