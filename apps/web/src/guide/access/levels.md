# Access levels: modules, Viewer, Editor, Admin

Access is given per person on **Users**, in two steps.

## 1. Modules (tabs)
**Infra** and **JobBag** are the modules. A person sees a module's tab only when it is ticked.

## 2. A level for each screen
For every screen in a ticked module (Servers, Projects, Monitoring, Vendors, Payments…) choose one:

| Level | Can |
|---|---|
| **None** | not see the screen |
| **Viewer** | read it, search, filter and export |
| **Editor** | everything a Viewer can, plus **+ New**, **Edit**, **Import**, **Mass edit** and actions like **Mark paid** or **Publish** |
| **Admin** | everything an Editor can, plus **Delete**, and the screen's settings (for example the Monitoring alert rules, Teams channels and routes) |

Each level includes the ones below it. Give people the lowest level they need.

## Examples
- A developer who records hosting: **Infra** ticked; **Projects**, **Servers** and **Integrations** at Editor; Monitoring at Viewer.
- An accounts person: **JobBag** ticked; **Vendors**, **Vendor Services**, **Payments** and **Reminders** at Editor; no Infra.
- A team lead who also manages alerts: Monitoring at **Admin**.

## Things to know
- **Notes** on a record follow the record: whoever can read it sees its notes, and whoever can edit it can add one.
- **Reminder Groups** use the **Reminders** level.
- **Environments** and **Integrations** are edited inside a project, and each has its own level: give **Projects**, **Environments** and **Integrations** the same level.
- Lessons and buttons someone can't use are simply not shown to them: see [I can't see a screen or a button](guide:help/cant-see).
- A change to someone's access reaches them within **15 minutes**, or at once if they sign out and in again.
