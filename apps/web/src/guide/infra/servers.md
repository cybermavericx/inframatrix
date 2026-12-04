# Servers

**Infra → Servers** lists every server we host on. Add one with **+ New**.

## The fields
| Field | What to enter |
|---|---|
| **Server name** | The name the team uses (it is shown everywhere: projects, Monitoring, alerts) |
| **Subscription**, **Location** | The cloud subscription and region or data centre |
| **Provider** | Azure, AWS, Contabo, On-prem or Other |
| **Panel** | CloudPanel, Plesk or None |
| **OS name**, **OS version** | e.g. Ubuntu, 24.04 |
| **Status** | active, maintenance or decommissioned |
| **Hosting capacity** | How many sites (environments) it should hold |
| **AMC** | Ticked when the server is under a maintenance contract |
| **Public IP**, **Private IP** | The addresses. Monitoring compares each site's DNS with the **Public IP** |
| **Configured date** | When it was set up |

> **Tip:** fill the **Public IP** carefully. If it's wrong, every site on the server shows "DNS not our server" in Monitoring.

## In a server's details
- **Tags**: flags such as "To be dismantled". Every environment on the server shows the server's tags too (marked as coming from the server).
- **Hosting on this server**: every environment that runs on it, with its project and URL. Click one to open its project. **Export** downloads this list.
- **Activity**: its change history and notes; **Attachments**: files.

## Capacity
The **Dashboard** compares each server's **Hosting capacity** with the environments on it, fullest first, so you can see where there is room.

## Deleting a server
Deleting is permanent. The environments that ran on it stay, with their **Server** left empty: move them to their new server first (on the project, or several at once with [Mass edit](guide:lists/mass-edit)).
