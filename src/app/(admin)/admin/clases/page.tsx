import { ClassesWorkspace } from "@/components/admin/ClassesWorkspace";
import { loadAdminClassesAndSummaries } from "@/lib/admin-classes-workspace";

export default async function AdminClassesPage() {
  const data = await loadAdminClassesAndSummaries();

  return (
    <ClassesWorkspace
      initialClasses={data.initialClasses}
      teacherOptions={data.teacherOptions}
      initialUnitSummaries={data.unitSummaries}
    />
  );
}
