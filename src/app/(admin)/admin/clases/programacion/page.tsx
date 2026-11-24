import { UnitScheduleWorkspace } from "@/components/admin/UnitScheduleWorkspace";
import { getAdminSchedulePageData } from "@/lib/admin-classes-workspace";

export default async function AdminClassSchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ unitId?: string }>;
}) {
  const { unitId } = await searchParams;
  const detailData = await getAdminSchedulePageData(unitId);

  return (
    <UnitScheduleWorkspace
      unitSummaries={detailData.unitSummaries}
      initialUnit={detailData.initialUnit}
      initialClasses={detailData.initialClasses}
      initialTeachersByClass={detailData.initialTeachersByClass}
    />
  );
}
