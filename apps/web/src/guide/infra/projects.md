# Projects

A **project** is one website or application we build or host. Where it runs is recorded in its [environments](guide:infra/environments).

**Infra → Projects → + New project** (or press [[N]]). The lesson **Add a project and its hosting** walks through it.

## The fields (Overview tab)
| Field | What to enter |
|---|---|
| **Name** | The project's name |
| **Status** | Active, On hold, Archived… (the list is managed in [Project Statuses](guide:infra/project-statuses)) |
| **Point of Contact** | The person responsible. Monitoring can send this person their project's alerts |
| **Developers** | Who works on it |
| **AMC status** | active, inactive or internal |
| **AMC from**, **AMC to** | The maintenance contract's dates (needed when AMC is active) |
| **Notes** | Anything else |

Save, then use the **Environments** tab to add where it runs, and **Notes & activity** for remarks.

## Draft, ready and published
Every project has a state, shown as a badge:
- **draft**: something required is missing. The project shows a list: **Draft — incomplete:** followed by what to fix.
- **ready**: everything required is filled in. **Publish** is now possible.
- **published**: marked complete. **Revert to Draft** takes it back.

A project is **ready** when:
- a **Point of Contact** is chosen;
- when **AMC status** is active, both AMC dates are set (and **AMC to** is not before **AMC from**);
- it has **at least one environment**, and every environment has its **type, URL, server, git provider, repo URL and branch**;
- every environment with CI/CD **disabled** gives a **CI/CD reason**;
- every **live** environment either has its go-live checklist completed, with its document, who submitted it, the date and the version, or gives a reason it isn't completed;
- every integration has its value (and its key name, for key/value types).

> **Note:** publishing doesn't lock a project. It can still be edited, and it stays published.

## The list
- **By project**: one row per project with its state and hosting. Tick rows for **Publish selected**, **Revert to Draft**, **Mass edit**, **Export selected** or **Delete selected**.
- **By hosting**: one row per environment, across all projects: see [Environments](guide:infra/environments#by-hosting).
- **Export** / **Import** use one Excel file with two tabs, Projects and Environments: see [Exporting to Excel](guide:lists/export).

## Deleting a project
Deleting is permanent and also deletes its environments and their integrations. To keep the record, set a status such as **Archived** instead.
