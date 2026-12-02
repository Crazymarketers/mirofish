import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { createHash, randomBytes } from "node:crypto";
import { signIn, finishSecondStep, type Account } from "./support/auth";
import { invitePath, mailTo, signupCode } from "./support/mail";
import { E2E, ownerUrl } from "./support/env";

/**
 * Every role, end to end, in the order the product is built: super admin → business owner → sales.
 * One story on one fresh database: the super admin creates Acme Dental, its owner joins and invites a rep,
 * the rep builds a list and logs a call, and a second business (Beta Clinic) signs up on its own. Then
 * each role tries the others' screens, and Beta tries to reach Acme's data.
 *
 * CMO: the role exists in the database and in the permission rules, but there are no CMO screens yet
 * (research is a later phase) and the owner's invite form offers only Sales. The CMO tests cover what the
 * app supports today: a CMO invitation can be accepted and the CMO is kept out of owner, sales and
 * console screens. The CMO invitation itself is written straight to the database for that reason.
 */

const PW = "violet harbour lantern 42";
const admin: Account = { name: "Sam Staff", email: `sam@${E2E.staffDomain}`, password: "staff harbour lantern 77" };
const acmeOwner: Account = { name: "Ada Acme", email: "ada@acme-dental.example", password: PW };
const acmeRep: Account = { name: "Rex Rep", email: "rex@acme-dental.example", password: "rex quiet orchard 2024" };
const acmeCmo: Account = { name: "Cleo Cmo", email: "cleo@acme-dental.example", password: "cleo amber meadow 31" };
const betaOwner: Account = { name: "Bola Beta", email: "bola@beta-clinic.example", password: "bola silver canyon 58" };
const ACME = "Acme Dental";
const BETA = "Beta Clinic";
const LIST = "E2E Texas dentists";
const CALL_NOTE = "Spoke to Dr. Lopez; wants the Starter price by Friday.";

// Set as the story goes, and used by the blocking and isolation checks at the end.
const ids: { acmeLead?: string; acmeRep?: string; acmeTenant?: string } = {};
const pages: Partial<Record<"admin" | "owner" | "rep" | "cmo" | "beta", Page>> = {};
const contexts: BrowserContext[] = [];

async function pageFor(browser: Browser, who: keyof typeof pages): Promise<Page> {
  if (!pages[who]) {
    const ctx = await browser.newContext();
    contexts.push(ctx);
    pages[who] = await ctx.newPage();
  }
  return pages[who]!;
}

async function owner<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: ownerUrl });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

/** Joins from an invitation email: the Join page, then sign-in (and two-step setup for owners). */
async function acceptInvite(page: Page, who: Account, business: string) {
  await page.goto(await invitePath(who.email));
  await expect(page.getByRole("heading", { name: `Join ${business}` })).toBeVisible();
  await expect(page.getByText(who.email)).toBeVisible();
  await page.getByLabel("Full name").fill(who.name);
  await page.getByLabel("Choose a password").fill(who.password);
  await page.getByRole("button", { name: `Join ${business}` }).click();
  await expect(page.getByRole("heading", { name: "You’re on the team" })).toBeVisible();
  await signIn(page, who, "business");
  await page.getByRole("link", { name: "Open dashboard" }).click();
}

test.describe.configure({ mode: "serial" });
test.afterAll(async () => { for (const c of contexts) await c.close(); });

test.describe("Super admin", () => {
  test("creates the first super admin on /setup and turns on two-step sign-in", async ({ browser }) => {
    const page = await pageFor(browser, "admin");
    await page.goto("/setup");
    await page.getByLabel("Setup key").fill(E2E.setupToken);
    await page.getByLabel("Your name").fill(admin.name);
    await page.getByLabel("Staff email").fill(admin.email);
    await page.getByLabel("Password").fill(admin.password);
    await page.getByRole("button", { name: "Create super admin" }).click();
    await expect(page.locator("#ok")).toBeVisible();

    await signIn(page, admin, "staff");
    await page.getByRole("link", { name: "Open the console" }).click();
    await expect(page).toHaveURL(/\/console$/);
  });

  test("/setup is closed once a super admin exists", async ({ browser }) => {
    const page = await pageFor(browser, "admin");
    await page.goto("/setup");
    await expect(page.getByLabel("Setup key")).toHaveCount(0);
  });

  test("creates a business, and the owner gets an invitation email", async ({ browser }) => {
    const page = await pageFor(browser, "admin");
    await page.goto("/console/businesses/new");
    await page.getByLabel("Business name").fill(ACME);
    await page.getByLabel("Industry").fill("Dental clinics");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Full name").fill(acmeOwner.name);
    await page.getByLabel("Work email").fill(acmeOwner.email);
    await page.getByRole("button", { name: "Continue" }).click(); // to plan and products
    await page.getByRole("button", { name: "Continue" }).click(); // to wallet and routing
    await page.getByRole("button", { name: "Continue" }).click(); // to check and create
    await page.getByRole("button", { name: "Create business" }).click();
    await expect(page.getByText("Business created")).toBeVisible();
    await expect(page.getByText(`Invitation for ${acmeOwner.name} is ready`)).toBeVisible();

    const mail = mailTo(acmeOwner.email);
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toContain(ACME);
    await invitePath(acmeOwner.email);
  });
});

test.describe("Business owner", () => {
  test("accepts the invitation, sets up two-step sign-in and opens the dashboard", async ({ browser }) => {
    const page = await pageFor(browser, "owner");
    await acceptInvite(page, acmeOwner, ACME);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText(ACME).first()).toBeVisible();
  });

  test("invites a sales rep", async ({ browser }) => {
    const page = await pageFor(browser, "owner");
    await page.goto("/app/team");
    await page.getByRole("button", { name: "Invite someone" }).first().click();
    await page.getByLabel("Full name").fill(acmeRep.name);
    await page.getByLabel("Work email").fill(acmeRep.email);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText(`Invite sent to ${acmeRep.email}`)).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(acmeRep.name) })).toContainText("Invited");
    await invitePath(acmeRep.email);
  });

  test("can't invite a CMO yet: the invite form offers only the Sales role", async ({ browser }) => {
    const page = await pageFor(browser, "owner");
    await page.goto("/app/team");
    await page.getByRole("button", { name: "Invite someone" }).first().click();
    await expect(page.getByLabel("Role").locator("option")).toHaveText(["Sales"]);
    await page.getByRole("button", { name: "Cancel" }).click();
  });
});

test.describe("CMO (role exists, screens come later)", () => {
  test("accepts a CMO invitation and signs in", async ({ browser }) => {
    // The owner screen can't create a CMO invitation yet (see above), so this one is written directly.
    const token = randomBytes(32).toString("base64url");
    await owner(async (c) => {
      const t = await c.query<{ id: string; owner: string }>(
        "select t.id, u.id as owner from identity.tenants t join identity.users u on u.tenant_id = t.id and u.role = 'owner' where t.name = $1", [ACME]);
      ids.acmeTenant = t.rows[0].id;
      await c.query(`insert into identity.invitations(tenant_id, email, name, role, token_hash, invited_by, expires_at)
        values ($1, $2, $3, 'cmo', $4, $5, now() + interval '7 days')`,
        [t.rows[0].id, acmeCmo.email, acmeCmo.name, createHash("sha256").update(token).digest("hex"), t.rows[0].owner]);
    });
    const page = await pageFor(browser, "cmo");
    await page.goto(`/invite/${token}`);
    await page.getByLabel("Choose a password").fill(acmeCmo.password);
    await page.getByRole("button", { name: `Join ${ACME}` }).click();
    await expect(page.getByRole("heading", { name: "You’re on the team" })).toBeVisible();
    await signIn(page, acmeCmo, "business");
    await page.getByRole("link", { name: "Open dashboard" }).click();
    // No CMO workspace yet, so the CMO gets the restricted state rather than an owner page.
    await expect(page.getByRole("heading", { name: "Only the owner can open this" })).toBeVisible();
  });
});

test.describe("Sales rep", () => {
  test("accepts the invitation and lands in the sales app", async ({ browser }) => {
    const page = await pageFor(browser, "rep");
    await acceptInvite(page, acmeRep, ACME);
    await expect(page).toHaveURL(/\/sales$/);
  });

  test("builds a prospect list from a search", async ({ browser }) => {
    const page = await pageFor(browser, "rep");
    await page.goto("/sales/prospects");
    await page.getByLabel("Industry").selectOption("Dental clinics");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("heading", { name: /companies? found/ })).toBeVisible();
    await page.getByRole("checkbox", { name: "Select Bright Smile Dental" }).check();
    await page.getByRole("button", { name: "Add 1 to a list" }).click();
    await page.getByLabel("List", { exact: true }).selectOption("new");
    await page.getByLabel("New list name").fill(LIST);
    await page.getByRole("button", { name: "Add to list" }).click();
    await expect(page.getByRole("row", { name: /Bright Smile Dental/ })).toContainText("In a list");

    await page.goto("/sales/lists");
    await expect(page.getByText(LIST).first()).toBeVisible();
    await expect(page.getByText("Bright Smile Dental").first()).toBeVisible();
  });

  test("reveals a contact, makes them a lead and logs a call with an outcome", async ({ browser }) => {
    const page = await pageFor(browser, "rep");
    await page.goto("/sales/prospects");
    await page.getByLabel("Industry").selectOption("Dental clinics");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("link", { name: "View Bright Smile Dental" }).click();
    await expect(page.getByRole("heading", { name: "Bright Smile Dental", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Reveal contact details for Dr. Maria Lopez" }).click();
    const row = page.getByRole("row", { name: /Dr\. Maria Lopez/ });
    await expect(row).toContainText("Verified");
    await row.getByRole("button", { name: "Make my lead" }).click();
    await expect(row).toContainText("Lead");

    await page.goto("/sales/pipeline");
    await page.getByRole("link", { name: "Dr. Maria Lopez" }).first().click();
    await expect(page).toHaveURL(/\/sales\/leads\/[0-9a-f-]{36}$/);
    ids.acmeLead = page.url().split("/").pop();
    await expect(page.getByRole("heading", { name: "Dr. Maria Lopez", level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Log a call" }).click();
    await page.getByRole("button", { name: "Interested", exact: true }).click();
    await page.getByLabel("Notes").fill(CALL_NOTE);
    await page.getByRole("button", { name: "Log call" }).click();
    await expect(page.getByText("Last outcome: Interested")).toBeVisible();
    const history = page.getByRole("region", { name: "History" });
    await expect(history).not.toContainText("Nothing logged yet");
    await expect(history).toContainText(/call/i);
    await expect(history).toContainText(acmeRep.name);
  });

  test("the owner sees the rep's work: the call on the lead, and the lead and list in Activity", async ({ browser }) => {
    const page = await pageFor(browser, "owner");
    await page.goto(`/sales/leads/${ids.acmeLead}`);
    const history = page.getByRole("region", { name: "History" });
    await expect(history).toContainText(/call/i);
    await expect(history).toContainText(acmeRep.name);
    await expect(page.getByText("Last outcome: Interested")).toBeVisible();

    await page.goto("/app/team");
    ids.acmeRep = (await page.getByRole("link", { name: acmeRep.name, exact: true }).getAttribute("href"))!.split("/").pop();
    await page.goto("/app/activity");
    await expect(page.getByText("Added Dr. Maria Lopez as a lead")).toBeVisible();
    await expect(page.getByText(`Created the list “${LIST}”`)).toBeVisible();
  });
});

test.describe("A second business signs up on its own", () => {
  test("Beta Clinic's owner signs up, verifies the email, sets up the business and two-step sign-in", async ({ browser }) => {
    const page = await pageFor(browser, "beta");
    await page.goto("/sign-up");
    await page.getByLabel("Full name").fill(betaOwner.name);
    await page.getByLabel("Work email").fill(betaOwner.email);
    await page.getByLabel("Password").fill(betaOwner.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await page.getByRole("textbox", { name: "Code", exact: true }).fill(await signupCode(betaOwner.email));
    await page.getByRole("button", { name: "Verify email" }).click();
    await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
    await page.getByRole("link", { name: "Set up my business" }).click();
    await page.getByLabel("Business name").fill(BETA);
    await page.getByLabel("Industry").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("group", { name: "Team size" }).getByRole("button").first().click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(page.getByRole("heading", { name: `${BETA} is ready` })).toBeVisible();
    await page.getByRole("link", { name: "Open dashboard" }).click();
    await finishSecondStep(page, betaOwner);
    await page.getByRole("link", { name: "Open dashboard" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText(BETA).first()).toBeVisible();
  });
});

test.describe("Each role is blocked from the others' screens", () => {
  const consoleDenied = (page: Page) => expect(page.getByRole("heading", { name: "This console is for platform staff." })).toBeVisible();

  test("signed-out visitors are sent to sign-in", async ({ browser }) => {
    const ctx = await browser.newContext();
    contexts.push(ctx);
    const page = await ctx.newPage();
    for (const path of ["/app", "/app/team", "/sales", "/sales/leads/00000000-0000-0000-0000-000000000000"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/sign-in$/);
    }
    for (const path of ["/console", "/console/businesses"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/staff-sign-in$/);
    }
  });

  test("a sales rep can't open the console or any owner page", async ({ browser }) => {
    const page = await pageFor(browser, "rep");
    for (const path of ["/console", "/console/businesses", "/console/integrations"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
      await consoleDenied(page);
    }
    for (const path of ["/app", "/app/team", "/app/billing", "/app/settings", "/app/activity", "/app/sales/setup"]) {
      await page.goto(path);
      await expect(page, `${path} sends a rep back to the sales app`).toHaveURL(/\/sales$/);
    }
  });

  test("a CMO can't open owner pages, the sales app or the console", async ({ browser }) => {
    const page = await pageFor(browser, "cmo");
    for (const path of ["/app/team", "/app/billing", "/app/settings"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Only the owner can open this" }), path).toBeVisible();
    }
    for (const path of ["/sales", "/sales/prospects", "/sales/pipeline", `/sales/leads/${ids.acmeLead}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Only salespeople and the owner can open the sales app" }), path).toBeVisible();
      await expect(page.getByText("Dr. Maria Lopez")).toHaveCount(0);
    }
    for (const path of ["/console", "/console/businesses"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
      await consoleDenied(page);
    }
  });

  test("an owner can't open the console", async ({ browser }) => {
    const page = await pageFor(browser, "owner");
    for (const path of ["/console", "/console/businesses", `/console/businesses/${ids.acmeTenant}`, "/console/audit"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
      await consoleDenied(page);
    }
  });

  test("the super admin can't open a business's owner pages or sales app", async ({ browser }) => {
    const page = await pageFor(browser, "admin");
    for (const path of ["/app", "/app/team", "/sales", `/sales/leads/${ids.acmeLead}`]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(403);
      await expect(page.getByRole("heading", { name: "These pages are for the business’s own team." }), path).toBeVisible();
      await expect(page.getByText("Dr. Maria Lopez")).toHaveCount(0);
    }
  });
});

test.describe("One business can never see another's data", () => {
  test("Beta's owner sees none of Acme's people, leads, lists or activity", async ({ browser }) => {
    const page = await pageFor(browser, "beta");
    // Each page must load (its heading and Beta's own data show) before "Acme isn't here" means anything.
    await page.goto("/app/team");
    await expect(page.getByRole("heading", { name: "Team", level: 1 })).toBeVisible();
    await expect(page.getByText(betaOwner.name).first()).toBeVisible();
    for (const name of [acmeOwner.name, acmeRep.name, acmeCmo.name]) await expect(page.getByText(name)).toHaveCount(0);
    await page.goto("/app/activity");
    await expect(page.getByRole("heading", { name: "Activity", level: 1 })).toBeVisible();
    await expect(page.getByText(betaOwner.name).first()).toBeVisible();
    for (const text of [acmeRep.name, acmeOwner.name, "Dr. Maria Lopez", LIST]) await expect(page.getByText(text)).toHaveCount(0);
    await page.goto("/sales/pipeline");
    await expect(page.getByRole("heading", { name: "Team pipeline", level: 1 })).toBeVisible();
    await expect(page.getByText("Dr. Maria Lopez")).toHaveCount(0);
    await page.goto("/sales/lists");
    await expect(page.getByRole("heading", { name: "Prospect lists", level: 1 })).toBeVisible();
    await expect(page.getByText(LIST)).toHaveCount(0);
    await page.goto("/app");
    await expect(page.getByText(BETA).first()).toBeVisible();
    await expect(page.getByText(ACME)).toHaveCount(0);
  });

  test("Beta's owner can't open Acme's lead or Acme's rep by their links", async ({ browser }) => {
    const page = await pageFor(browser, "beta");
    await page.goto(`/sales/leads/${ids.acmeLead}`);
    await expect(page.getByRole("heading", { name: "We couldn’t find that" })).toBeVisible();
    await expect(page.getByText("Dr. Maria Lopez")).toHaveCount(0);
    await expect(page.getByText(CALL_NOTE)).toHaveCount(0);
    await page.goto(`/app/team/${ids.acmeRep}`);
    await expect(page.getByRole("heading", { name: "That page isn’t here" })).toBeVisible();
    await expect(page.getByText(acmeRep.email)).toHaveCount(0);
    await expect(page.getByText(acmeRep.name)).toHaveCount(0);
  });

  test("Acme's owner sees none of Beta's people", async ({ browser }) => {
    const page = await pageFor(browser, "owner");
    await page.goto("/app/team");
    await expect(page.getByText(betaOwner.name)).toHaveCount(0);
    await expect(page.getByText(acmeRep.name).first()).toBeVisible();
  });

  test("the super admin console lists both businesses", async ({ browser }) => {
    const page = await pageFor(browser, "admin");
    await page.goto("/console/businesses");
    await expect(page.getByText(ACME).first()).toBeVisible();
    await expect(page.getByText(BETA).first()).toBeVisible();
  });
});
