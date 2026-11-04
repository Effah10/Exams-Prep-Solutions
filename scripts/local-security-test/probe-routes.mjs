const paths = [
  "/dev/import-save-harness",
  "/dev/import-save-harness/sample",
  "/dev/import-save-harness/00000000-0000-4000-8000-000000000001",
  "/dev/import-save-harness/paper/00000000-0000-4000-8000-000000000010",
  "/dev/student-dashboard",
  "/dev/student-exams",
];

for (const path of paths) {
  const res = await fetch(`http://127.0.0.1:3000${path}`, { redirect: "manual" });
  const text = await res.text();
  const titleMatch = text.match(/<title>([^<]*)<\/title>/i);
  console.log(
    JSON.stringify({
      path,
      status: res.status,
      hasImportList: /Import batches|Upload a Word|disposable-import/i.test(text),
      hasNotFound: /This page could not be found/i.test(text),
      hasDashboard: /Your subjects|Revision plan/i.test(text),
      title: titleMatch ? titleMatch[1] : null,
      snippet: text.replace(/\s+/g, " ").slice(0, 220),
    }),
  );
}
