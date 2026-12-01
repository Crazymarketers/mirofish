import type { Metadata } from "next";
import { StaffSignIn } from "./StaffSignIn";
export const metadata: Metadata = { title: "Staff sign-in" };
export default function Page() {
  return <StaffSignIn domain={process.env.STAFF_EMAIL_DOMAIN ?? "platform.example"} />;
}
