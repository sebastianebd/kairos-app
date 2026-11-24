import { AdminSupervisionNav } from "@/components/admin/AdminSupervisionNav";

export default function AdminSupervisionLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <AdminSupervisionNav />
      {children}
    </div>
  );
}
