# Environments: where a project runs

An **environment** is one place a project runs: its **Live** site, a **Staging** copy, a **UAT** copy. Each has its own URL, server and code repository.

Open a project → **Environments** tab → **+ Add environment**.

## The fields
| Field | What to enter |
|---|---|
| **Type** | staging, uat or live |
| **URL** | The full address, e.g. `https://www.example.com` |
| **Server** | The server it runs on. Its IPs show in the list, with **Copy IP** |
| **Git provider**, **Repo URL**, **Repo branch** | Where the code is, and which branch this environment runs |
| **CI/CD** | **auto** (deploys by itself), **manual** (a person deploys) or **disabled** |
| **CI/CD reason** | Needed when CI/CD is disabled: why (for example, no repository connected) |
| **Go-live checklist completed** | Ticked when the go-live checklist was done |
| **Checklist document**, **submitted by**, **submitted date**, **version** | All needed once the checklist is ticked |
| **Checklist not-completed reason** | For a live environment whose checklist isn't done |

Under each environment, **Integrations → + Add** records the technology it uses: see [Integrations](guide:infra/integrations).

> **Tip:** as soon as a **live** environment with a URL is saved, Monitoring starts checking it. Nothing else to set up per site.

In an environment's **View** you can also add **Tags**, **Reminders** and notes, like on any record.

## By hosting
**Infra → Projects → By hosting** lists every environment of every project in one table. Use it to answer questions across projects:
- all live sites on one server (**Filter & group** → Server);
- every environment with CI/CD disabled;
- every site on PHP older than 8.3 (Filter & group → Integrations → the PHP version).

Here, environments can't be added or edited one by one (do that in their project), but several can be changed at once with **Mass edit**, e.g. moving many sites to a new server.

## Deleting an environment
**Delete** on its row in the project. Its integrations are deleted with it, and Monitoring stops checking it.
