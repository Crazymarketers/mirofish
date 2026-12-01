import { PermissionDenied } from "@/components/ui/States";
/** Rendered when requireActor() calls forbidden(): the server decided, the UI only reflects it. */
export default function Forbidden() {
  return (
    <div className="pc" style={{ minHeight: "100vh", padding: "40px 16px", background: "#F8F7F4" }}>
      <main id="main"><PermissionDenied /></main>
    </div>
  );
}
