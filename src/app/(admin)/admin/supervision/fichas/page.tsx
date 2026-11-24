import { TeacherStudentsView } from "@/components/teacher/TeacherStudentsView";
import { requireServerProfile } from "@/lib/session-server";

export default async function AdminSupervisionFichasPage() {
  await requireServerProfile({ allowedRoles: ["SUPER_ADMIN"] });
  return <TeacherStudentsView scope="all" />;
}
