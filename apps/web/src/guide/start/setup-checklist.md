# Setting up a new installation

Follow these steps in order when InfraMatrix is new, or when you take over an empty installation. Each step says where to go. You need administrator access.

> **Admin:** the server itself (installing, updating, backups) is described in `DEPLOY.md`, for whoever runs the server. This checklist starts once the app is running and you can sign in.

## 1. People and access
1. **Users** (top bar) → add each person, or send an **Invite**.
2. Give each person the **modules** (Infra, JobBag) and, per screen, a level: **Viewer** (read), **Editor** (add and change) or **Admin** (also delete and settings).
3. Tick **Require two-factor authentication** for everyone who should use it (they get 15 days).

Details: [Adding people](guide:access/people) and [Access levels](guide:access/levels).

## 2. The reference lists (Infra)
Fill these before projects, because project forms pick from them:
1. **Git Providers**: where code is hosted (e.g. GitLab, GitHub) with their address.
2. **Integration Types**: the kinds of technology you record per environment (CMS, PHP version, database, Cloudflare, mail…).
3. **Accounts**: shared service accounts an integration can point to (e.g. a Cloudflare account).
4. **Project Statuses**: check the list (Active, On hold, Archived, Suspended, Transferred) and which ones are monitored.

Details: [Integrations](guide:infra/integrations), [Git Providers and Tags](guide:infra/git-and-tags), [Project Statuses](guide:infra/project-statuses).

## 3. Servers
**Infra → Servers → + New** for each server: name, provider, panel, OS, **public and private IP**, status and hosting capacity. The public IP matters: Monitoring uses it to check that each site's DNS points to the right server. See [Servers](guide:infra/servers).

## 4. Projects and their environments
**Infra → Projects → + New project**: name, status, Point of Contact, developers. Save, then on **Environments** add one per place it runs (Live, Staging, UAT) with its URL and server, and its integrations. The lesson **Add a project and its hosting** walks through every field.

As soon as a **Live** environment with a URL is saved, Monitoring starts checking it. Nothing else to do per site. See [Projects](guide:infra/projects) and [Environments](guide:infra/environments).

> **Tip:** many projects at once? Fill the two-tab Excel file instead: [Exporting to Excel](guide:lists/export#projects) and [Importing from Excel](guide:lists/import).

## 5. Monitoring rules
**Infra → Monitoring → Alert rules**. The defaults are sensible; read [Alert rules: every setting](guide:alerts/alert-rules) and change what you need. Set **Integration types that mean "behind a CDN/proxy"** to your Cloudflare integration type, so sites behind Cloudflare aren't reported as "DNS not our server".

## 6. Teams alerts
1. Create a Teams channel for alerts and connect it: [Set up a Teams channel](guide:alerts/teams-channel).
2. Add at least one route, e.g. **All sites → that channel**: [Routes](guide:alerts/routes). Without a route, nobody is alerted.
3. Click **Send test** and check the card arrives.

## 7. JobBag
1. **Vendors**, then **Vendor Services** (what we buy, cost, expiry).
2. **Clients**.
3. **Payments**: what we pay vendors and bill clients, with their repeats. The lessons **Add a vendor and its service** and **Record a payment or bill a client** walk through them.
4. **Reminders** on renewals and payments, and **Reminder Groups** for teams that should receive them.

Details: [Vendors and their services](guide:jobbag/vendors), [Payments](guide:jobbag/payments), [Reminders](guide:jobbag/reminders).

## 8. Check
- The Dashboard shows the servers' capacity and projects by Point of Contact.
- Monitoring shows every live site, and the Teams channel received the test card.
