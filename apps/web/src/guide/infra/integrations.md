# Integrations: the technology each environment uses

An **integration** records one piece of technology an environment uses: its CMS, PHP version, database, Cloudflare, mail service, analytics… The **kind** of thing is an **Integration Type**; the value for one environment is an **Integration**.

## 1. Integration Types (the list of kinds)
**Infra → Integration Types → + New**. Each type has a **Behavior** that decides what you fill in per environment:

| Behavior | Per environment you enter | Example |
|---|---|---|
| **generic_value** | one **Identifier / Config ID** | a Google Analytics ID |
| **key_value** | a **Key name** and a **Value** | an environment setting |
| **account_select_optional** | an **Account** (from Infra → Accounts) | the Cloudflare account the site uses |
| **custom_fields** | the type's own fields | PHP: version; CMS: name, version, login URL |

### Custom fields
For a **custom_fields** type, add its fields: **Field key**, **Field label**, **Kind** (**Text**, or **Version number**, which sorts and compares like a version: 8.3 < 8.3.35 < 8.4) and an optional **Validation**:
- **Allowed values**: one per line. Any other value is still saved, but **flagged**.
- **Avoidable values**: one per line. A value that contains one of them is **flagged** (for example "5.6" to flag PHP 5.6).

Flagged values show on the **Dashboard** ("Flagged") with their project.

### Current, outdated, EOL
Once a type with **Allowed values** is saved, its **Option status** lists each allowed value with a status: **Current**, **Outdated** or **EOL** (end of life). Change a value's status, e.g. PHP 8.1 → EOL, and every environment using it counts as having outdated technology at once; no site needs editing. Find them on **By hosting** with **Filter & group** → **Has outdated technology** is Yes, or filter by the field's status.

> **Warning:** never create a field for passwords or secrets. Fields named like "password" or "secret" are refused.

## 2. Accounts
**Infra → Accounts**: shared service accounts (e.g. "Cloudflare: main account"), each with its integration type. An **account_select_optional** integration points to one, so you can see every site on an account.

## 3. Adding an integration to an environment
Open the project → **Environments** → under the environment, **Integrations → + Add** → choose the type and fill what it asks. Each environment can have many.

## The Integrations list
**Infra → Integrations** lists every integration of every environment. It is for finding, filtering and exporting, for example "every site on WordPress older than 6.5". Integrations are added and changed inside their project; here you can also **Import** many at once from Excel, and an Admin can delete one.

## Deleting
An integration type that integrations still use can't be deleted: the message lists them. Deleting an account leaves its integrations without an account.
