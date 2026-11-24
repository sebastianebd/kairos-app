import { TeacherLessonsView } from "@/components/teacher/TeacherLessonsView";
import { requireServerProfile } from "@/lib/session-server";

export default async function AdminSupervisionLessonsPage() {
  const profile = await requireServerProfile({ allowedRoles: ["SUPER_ADMIN"] });
  return <TeacherLessonsView scope="all" currentUserId={profile.id} />;
}
