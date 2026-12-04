# Incidents, repeats and "I'm on it"

Every problem is recorded as an **incident** on **Monitoring → Incidents**: what, which site or server, the detail, when it started, how long it lasted, how many alerts were sent, and who is handling it.

## The kinds of incident
| Incident | Repeated while open? |
|---|---|
| Site down, Server likely down, Cloudflare likely down | Yes |
| Site slow, SSL certificate problem | Yes |
| Monitor network problem | Yes |
| SSL certificate expiring, Certificate changed, DNS not our server, Redirects to another domain | No: alerted once |

## Repeats
An open incident is alerted again every **6 hours** (the "Repeat the alert while still open" rule: 1 to 24 hours, or Never), so a long outage isn't forgotten.

## "I'm on it"
Click **I'm on it** on an incident to tell the team you are handling it. The incident shows your name, and **its repeat alerts stop**. The Resolved message still goes out when it is fixed.

## History
Open incidents are listed first; **All (latest 500)** shows closed ones too. Checks are kept for **90 days**; a site's **History** shows its last 7 days.
