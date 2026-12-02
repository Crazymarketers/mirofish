import { expect, type Page } from "@playwright/test";
import { totpAt, TOTP } from "../../modules/identity/totp";

export type Account = { email: string; password: string; name: string; secret?: string };

const usedSteps = new Map<string, number>();

/**
 * A fresh 6-digit code. The app accepts each step only once (and one step either side of now), so a
 * second sign-in in the same 30 seconds uses the next step, and waits if that is used too.
 */
export async function nextCode(secret: string): Promise<string> {
  for (;;) {
    const now = Math.floor(Date.now() / 1000 / TOTP.stepSeconds);
    const last = usedSteps.get(secret) ?? 0;
    const step = Math.max(now, last + 1);
    if (step <= now + TOTP.window) {
      usedSteps.set(secret, step);
      return totpAt(secret, step * TOTP.stepSeconds * 1000);
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

/**
 * Signs in on the business or staff sign-in page. The first time an owner or staff member signs in they
 * must set up two-step sign-in: the key shown under the QR code is saved on the account for later codes.
 */
export async function signIn(page: Page, who: Account, audience: "business" | "staff") {
  await page.goto(audience === "staff" ? "/staff-sign-in" : "/sign-in");
  await page.getByLabel("Work email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await finishSecondStep(page, who);
}

/** After the password (or right after sign-up): set up or enter the 6-digit code, if the account needs one. */
export async function finishSecondStep(page: Page, who: Account) {
  const setup = page.getByRole("heading", { name: "Set up your sign-in code" });
  const code = page.getByRole("heading", { name: "Enter your 6-digit code" });
  const done = page.getByRole("heading", { name: "You’re in" });
  await expect(setup.or(code).or(done)).toBeVisible();
  if (await setup.isVisible()) {
    const key = await page.locator("p", { hasText: "Enter this key instead" }).locator("b").innerText();
    who.secret = key.replace(/\s+/g, "");
    await page.getByRole("textbox", { name: "Code", exact: true }).fill(await nextCode(who.secret));
    await page.getByRole("button", { name: "Turn on sign-in codes" }).click();
    await expect(done).toBeVisible();
    await expect(page.getByText("Save your recovery codes")).toBeVisible();
  } else if (await code.isVisible()) {
    expect(who.secret, `${who.email} needs a saved sign-in key`).toBeTruthy();
    await page.getByRole("textbox", { name: "Code", exact: true }).fill(await nextCode(who.secret!));
    await page.getByRole("button", { name: "Verify code" }).click();
    await expect(done).toBeVisible();
  }
}
