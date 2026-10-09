import { studentInitials } from "@/lib/student/profile-display";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/students/admin-students.module.css";

export function StudentAvatar({ name, url, large = false }: { name: string; url: string | null | undefined; large?: boolean }) {
  return (
    <span className={cn(styles.avatar, large && styles.avatarLarge)} aria-hidden="true">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage URL
        <img src={url} alt="" />
      ) : (
        studentInitials(name)
      )}
    </span>
  );
}
