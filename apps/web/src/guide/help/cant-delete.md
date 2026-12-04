# "Can't delete — still referenced"

Deleting is permanent. Some records can't be deleted while others still use them, so nothing is left broken. The message (**Cannot delete this … — N records still reference it**) lists those records, each with a link: open them, move them to something else or delete them first, then delete again.

## Blocked while in use
| Record | Blocked by |
|---|---|
| **Vendor** | its vendor services and payments |
| **Vendor service** | its payments |
| **Client** | its payments |
| **Integration type** | the integrations that use it |
| **Project status** | the projects that have it |

Often the better choice is not to delete: set a vendor or client to **inactive**, a service to **DROPPED**, a project to **Archived**.

## Deleted together, or left empty
- **Project**: its environments and their integrations are deleted with it.
- **Environment**: its integrations are deleted with it, and Monitoring stops checking it.
- **Server**, **git provider**, **account**: the environments or integrations that used it stay, with that field left empty. Move them first (see [Mass edit](guide:lists/mass-edit)).

Deleting needs **Admin** on that screen. Every delete is recorded in the [Activity Log](guide:access/activity-log).
