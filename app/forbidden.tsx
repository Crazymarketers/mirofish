import { PermissionDenied, StaffOnlyConsole } from "@/components/ui/States";
import { getSession } from "@/modules/identity/sessions";
import { sessionToken } from "@/shared/security/request-context";

/** Rendered when requireActor() calls forbidden(): the server decided, the UI only reflects it. */
export default async function Forbidden() {
  // Business people are refused the console; platform staff are refused a business's own pages.
  const staff = (await getSession(await sessionToken()))?.role === "super_admin";
  return (
    <div className="pc" style={{ minHeight: "100vh", padding: "40px 16px", background: "#F8F7F4" }}>
      <main id="main">{staff ? <StaffOnlyConsole /> : <PermissionDenied />}</main>
    </div>
  );
}
