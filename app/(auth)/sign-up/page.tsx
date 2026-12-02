import type { Metadata } from "next";
import { cookies } from "next/headers";
import { signupState } from "@/modules/identity/signup";
import { SIGNUP_COOKIE } from "./cookie";
import { SignUp } from "./SignUp";

export const metadata: Metadata = { title: "Create your account" };

/** Design: flow-biz-01-signup. A reload keeps the step: the sign-up cookie says how far they got. */
export default async function Page() {
  const st = await signupState((await cookies()).get(SIGNUP_COOKIE)?.value);
  return <SignUp start={st ? (st.verified ? { step: "d" } : { step: "c", email: st.email }) : { step: "f" }} />;
}
