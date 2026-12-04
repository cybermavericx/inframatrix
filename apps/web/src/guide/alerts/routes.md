# Routes: who gets which alerts

A **route** says: the alerts of *these sites* go to *this place*. You need at least one, or nobody is alerted.

**Infra → Monitoring → Who gets alerts → + Add route**:
| Field | Choices |
|---|---|
| **Alerts of** | All sites · Every site on a server · Every site of a project · One site · Each project → its POC |
| **Go to** | A Teams channel · A person · A reminder group (e-mail) |
| **Outages only** | Tick to send only site down / server down (not SSL, slow, DNS…) |

## Examples
- **All sites → Teams channel "Infra alerts"**: the whole team sees everything. Start with this one.
- **Every site on a server → a person**: the owner of a server hears about its sites.
- **Each project → its POC**: every project's Point of Contact hears about their own sites (it follows POC changes automatically).

## How delivery works
- **A person** gets the alert in their own Teams chat, if they connected one ([My Teams chat](guide:alerts/my-teams-chat)), and by e-mail when [e-mail alerts](guide:alerts/email) are on. With e-mail off and no Teams chat, a route to a person reaches **nobody**.
- **A reminder group** is e-mailed (only when e-mail alerts are on).
- If several routes reach the same place, it gets each alert **once**.
- Alerts recorded while no route could deliver them are sent as soon as a route can (as one summary card when there are more than 5).
- Each route can be switched off (**On**) or changed to **Outages only** in the list.
