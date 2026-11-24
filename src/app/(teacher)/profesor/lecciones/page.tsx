import { TeacherLessonsView } from "@/components/teacher/TeacherLessonsView";
import { requireServerProfile } from "@/lib/session-server";

export default async function TeacherLessonsPage() {
  const profile = await requireServerProfile({ allowedRoles: ["TEACHER"] });
  return <TeacherLessonsView scope="assigned" currentUserId={profile.id} />;
}
