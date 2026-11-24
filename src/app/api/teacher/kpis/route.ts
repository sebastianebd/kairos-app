import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { jsonError, withErrorHandling } from "@/lib/http";
import { calculateKpis } from "@/lib/kpis";
import { getTeacherClassFilterIds, resolveTeacherScopeFromReq } from "@/lib/teacher";
import { uuidV4Schema } from "@/lib/validators";

export const GET = withErrorHandling(async (req: NextRequest) => {
  const auth = await requireAuth(req, { allowedRoles: ["TEACHER", "SUPER_ADMIN"] });
  if (!auth.ok) return auth.response;

  const scope = resolveTeacherScopeFromReq(auth.user, req);
  const classId = new URL(req.url).searchParams.get("classId") || undefined;
  if (classId && !uuidV4Schema.safeParse(classId).success) {
    return jsonError(400, "classId inválido");
  }

  if (classId) {
    const filterResult = await getTeacherClassFilterIds(auth.user, classId, scope);
    if (!Array.isArray(filterResult)) return filterResult;
    const kpis = await calculateKpis({ classId });
    return NextResponse.json({ kpis });
  }

  if (scope === "all") {
    const kpis = await calculateKpis();
    return NextResponse.json({ kpis });
  }

  const classIds = await getTeacherClassFilterIds(auth.user, undefined, scope);
  if (!Array.isArray(classIds)) return classIds;
  const kpis = await calculateKpis({ classIds });
  return NextResponse.json({ kpis });
});
