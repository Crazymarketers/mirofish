
## ProveAndLaunch Design Brief for Claude

### Before you start
- Turn on these skills in Settings: Design (Anthropic), audit-suite (includes emil-design-engineering, make-interfaces-feel-better, web-animation-design), VectorLab UI/UX Skills, Superpowers.
- Open the existing ProveAndLaunch artifact in the same chat, so Claude can see the current sales design.
- Paste everything below the line as one message.
- Ask Claude to plan first, then design one interface at a time: Admin → Research/CMO → Sales → Owner.

### Your role

You are a principal product designer working at the level of Linear, Stripe and Vercel. Use the design, audit-suite, VectorLab and Superpowers skills. Before designing anything, read this whole brief, restate the product in your own words, list every screen and every dependency between them, and ask me any questions you need answered. Then design.

### Keep what exists

The current ProveAndLaunch sales interface in this chat is approved. Keep its layout, visual language, colors, type and component style. Every new interface must look like the same product. Extend the sales design; do not redesign it unless something breaks the rules below.

### The product

ProveAndLaunch is one platform that closes the loop between research and revenue for businesses that already have revenue:

Test the idea → find the real buyers → run the ads → sell → learn → test again.
- Idea model: a business tests a new product or offer on an AI-simulated audience. It gets a verdict, a score, reasons, objections, and suggestions on how to make it work, plus the best target segments.
- Ad model: the business uploads 2–4 ad versions. The virtual audience reacts. The platform picks the winner, explains why, and drafts copy per segment using idea-test results and real sales language. The CMO approves. The platform publishes to Meta and Google, syncs real results, and keeps optimizing.
- Sales: a winning idea test produces a list of real prospects (from Apollo, Lusha, TheirStack, Treg). Leads from ads also land here. Sales runs meetings, calls, emails and texts.
- Learning loop: every call, reply, deal and ad result feeds back into the simulation, so each business's predictions get more accurate. This data is the business's proprietary knowledge.
- Reaction and Market models exist but are out of scope for this design. Show them only as "coming soon" if at all.

### Roles and what each sees

Role

Sees

Never sees

Super admin (platform owner)

All client businesses, all integrations and API keys, usage, credits, billing, system health, audit logs

Nothing hidden

Business owner

Everything in their own business: research, ads, sales, team, billing

Other businesses, integration keys

CMO / strategy lead

Idea tests, ad tests, campaigns, copy approvals, learning insights (aggregated from sales)

Individual sales screens, other businesses, integration keys

Sales

Their leads, pipeline, meetings, calls, emails, texts, prospect lists

Research, campaigns, ad spend, other reps' private notes unless shared

Sales activity flows into the learning engine automatically. The CMO sees aggregated insight (e.g. "62% of clinic owners said price was the blocker"), never raw sales screens.

### Interfaces to design

#### 1. Super admin console
- Overview: businesses, active users, tests run, ads live, credits used, revenue.
- Businesses list and detail: plan, seats, usage, suspend/reactivate.
- Integrations: connection status for Apollo, Lusha, TheirStack, Treg, Meta, Google, Stripe; credit balances; last sync; errors.
- Audit log and security alerts.

#### 2. Research / CMO workspace
- Home: recent tests, live campaigns, items awaiting approval, prediction accuracy score.
- New idea test flow: describe idea → define audience → run → verdict.
- Verdict screen: score, one-line answer, persona quotes, objections, suggestions, best segments, and a primary action "Send buyers to Sales".
- Ad test flow: upload creatives → choose segment → simulate → winner with reasons.
- Copy approval queue: per-segment drafts, edit, approve, reject.
- Campaigns: live Meta/Google ads, spend, predicted vs actual results.
- Learning insights: what real buyers are saying, how predictions are improving.

#### 3. Sales workspace (extend the existing design)
- Prospect lists created from idea tests, with source and reason ("Matched: Texas dental clinics, 10–50 staff").
- Pipeline, lead detail, meetings, call/email/SMS logging with quick outcome tags (interested, too expensive, not now, wrong fit) that feed the learning loop.
- Leads arriving from ads, clearly labeled.

#### 4. Business owner view
- One combined dashboard showing the full loop: tests → campaigns → leads → deals → revenue.
- Team management: invite users, assign CMO or sales roles.
- Billing and plan.

### Dependencies to respect
- A prospect list exists only after an idea test produces segments.
- Ad copy drafts depend on idea-test results and sales language; nothing publishes without CMO approval.
- Leads from ads appear in sales automatically.
- Learning insights need sales outcomes and ad results; show helpful empty states before data exists.
- Integrations are configured only by the super admin; clients see results, never keys.
- Navigation must change by role: users only see menu items they are allowed to use.

### Design rules
- Less is more: minimal copy, generous space, one clear primary action per screen.
- Emotionally resonant, not corporate.
- Tell the loop story visually: users should always know where they are in test → target → ads → sell → learn.
- Design every state: empty, loading, error, success, permission denied.
- Mobile-responsive and accessible (WCAG AA contrast, keyboard navigation).
- Subtle, purposeful motion only.
- Mark simulated results clearly as AI-simulated, not real customer interviews.

### Process
- Restate the product and list all screens and dependencies. Wait for my approval.
- Define the shared design system based on the existing sales UI.
- Design one interface at a time, starting with the Super admin console.
- After each interface, run a design audit using the installed skills and fix issues before moving on.
