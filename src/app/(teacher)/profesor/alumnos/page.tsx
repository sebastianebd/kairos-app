import { TeacherStudentsView } from "@/components/teacher/TeacherStudentsView";
import { requireServerProfile } from "@/lib/session-server";

export default async function TeacherStudentsPage() {
  await requireServerProfile({ allowedRoles: ["TEACHER"] });
  return <TeacherStudentsView scope="assigned" />;
}
