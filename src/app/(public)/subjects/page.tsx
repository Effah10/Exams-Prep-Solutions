import type { Metadata } from "next";
import Link from "next/link";

import { publicRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Subjects",
};

const subjects = ["English Language", "Mathematics", "Integrated Science", "Social Studies"];

export default function SubjectsPage() {
  return (
    <div className="mx-auto max-w-3xl px-5 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-[#01357B]">Subjects</h1>
      <p className="mt-4 text-sm leading-7 text-[#3d5270]">
        A fuller subject experience will be designed here next. The four core subjects are listed below.
      </p>
      <ul className="mt-6 space-y-2 text-sm font-medium text-[#01357B]">
        {subjects.map((subject) => (
          <li key={subject}>{subject}</li>
        ))}
      </ul>
      <p className="mt-8 text-sm">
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
