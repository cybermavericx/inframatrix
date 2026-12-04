# Git Providers and Tags

## Git Providers
**Infra → Git Providers**: where code is hosted, e.g. "GitLab" with its **Base URL** `https://gitlab.com`. Each environment picks its git provider, then its own **Repo URL** and **Repo branch**.

Deleting a git provider leaves the environments that used it without one (and they become draft until a provider is chosen again).

## Tags (flags)
A **tag** is a short coloured label you attach to a record to flag it, e.g. "To be dismantled", "Migrating", "Client handled".

- **Attach**: open a server or an environment → **Tags / Flags** → type to search, or type a new name to create it.
- **Inherited**: an environment also shows its **server's** tags, marked as coming from the server. Tag a server "To be dismantled" and every site on it shows it.
- **Manage the list**: **Infra → Tags**: rename, change the **Color** (gray, green, blue, amber, red) and add a **Description** of what the tag means.
