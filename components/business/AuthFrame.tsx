import type { ReactNode } from "react";

/** Design: the business auth layout (BizSignup, BizOnboard, BizSignin). Dark panel on the left, the form on the right. */
export function AuthFrame({ title, lede, skip = "Skip to the form", children }: { title: string; lede: string; skip?: string; children: ReactNode }) {
  return (
    <div className="pc bx">
      <a className="skip" href="#main">{skip}</a>
      <div className="auth">
        <section>
          <span className="wm">PROVEANDLAUNCH<sup style={{ fontSize: 9 }}>®</sup></span>
          <div className="stack" style={{ gap: 16 }}><h1 className="display d-l">{title}</h1><p style={{ color: "#BDBDB3", maxWidth: 360 }}>{lede}</p></div>
          <span className="tiny" style={{ color: "#A3A399" }}>Your data stays yours.</span>
        </section>
        <main id="main">{children}</main>
      </div>
    </div>
  );
}
