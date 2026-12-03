import type { Role } from "@/modules/identity/permissions";

/** The first page for someone who opens the site root: staff get the console, business roles their workspace. */
export function homeFor(role: Role | null): string {
  if (!role) return "/sign-in";
  return role === "super_admin" ? "/console" : "/app";
}
