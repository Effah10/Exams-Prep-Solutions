import { requireStudent } from "@/lib/auth/require-student";
import { loadMockCatalogue } from "@/lib/student/mock/queries";
import { MockSetupView } from "@/components/student/mock/mock-setup-view";

export default async function MockPage() {
  await requireStudent();
  return <MockSetupView result={await loadMockCatalogue()} />;
}
