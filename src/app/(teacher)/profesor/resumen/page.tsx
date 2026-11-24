import { TeacherResumenView } from "@/components/teacher/TeacherResumenView";
import { requireServerProfile } from "@/lib/session-server";

export default async function TeacherResumenPage() {
  await requireServerProfile({ allowedRoles: ["TEACHER"] });
  return <TeacherResumenView scope="assigned" />;
}
