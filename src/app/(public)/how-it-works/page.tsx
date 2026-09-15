import type { Metadata } from "next";
import Link from "next/link";

import { publicRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "How it works",
};

export default function HowItWorksPage() {
  return (
    <div className="mx-auto max-w-3xl px-5 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-[#01357B]">How it works</h1>
      <p className="mt-4 text-sm leading-7 text-[#3d5270]">
        This page is a placeholder. The practice path will be designed here next.
      </p>
      <p className="mt-6 text-sm">
        <Link
          href={publicRoutes.home}
          className="font-semibold text-[#01357B] hover:text-[#219653] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#01357B]"
        >
          Back to home
        </Link>
      </p>
    </div>
  );
}
