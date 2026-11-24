import { TeacherAttendanceView } from "@/components/teacher/TeacherAttendanceView";
import { requireServerProfile } from "@/lib/session-server";
import { currentWeekSundayInSantiago } from "@/lib/timezone";

export default async function AdminSupervisionAttendancePage() {
  await requireServerProfile({ allowedRoles: ["SUPER_ADMIN"] });
  return (
    <TeacherAttendanceView
      scope="all"
      canAdminOverride
      defaultSundayYmd={currentWeekSundayInSantiago()}
    />
  );
}
