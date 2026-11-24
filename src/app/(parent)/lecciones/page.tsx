import { ParentHomeView } from "@/components/lessons/ParentHomeView";
import { requireServerProfile } from "@/lib/session-server";

export default async function ParentLessonsPage() {
  const profile = await requireServerProfile({ allowedRoles: ["PARENT"] });
  return <ParentHomeView profile={profile} />;
}
