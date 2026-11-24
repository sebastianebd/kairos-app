import { TeacherAttendanceView } from "@/components/teacher/TeacherAttendanceView";
import { requireServerProfile } from "@/lib/session-server";
import { currentWeekSundayInSantiago } from "@/lib/timezone";

export default async function TeacherAttendancePage() {
  await requireServerProfile({ allowedRoles: ["TEACHER"] });
  return (
    <TeacherAttendanceView
      scope="assigned"
      canAdminOverride={false}
      defaultSundayYmd={currentWeekSundayInSantiago()}
    />
  );
}
