# Sites that are not being checked

The **Not being checked** group on Monitoring lists sites that are not checked right now, and why:
| Shown as | Meaning | What to do |
|---|---|---|
| Waiting / checking | Added recently, waiting for its first check | Nothing: it is checked within a few minutes |
| Skipped | The URL can't be checked: an internal or private address, a port other than 80/443, or not http/https | Fix the URL on the environment, if it is wrong |
| Paused | Paused on purpose (e.g. planned maintenance), until a date | Ends by itself; or **Edit** → clear the pause |
| Not monitored | Switched off for this site (**Edit → Monitor this site**). Staging and UAT start switched off | Turn it on if it should be checked |
| Project not monitored | The project's status (e.g. Archived, Suspended, Transferred) has "Monitor sites" = No | Change the project's status to monitor it again |

None of these send alerts. For **Project not monitored** and **Skipped**, open incidents are also closed quietly (no "Resolved"); for Paused and Not monitored they stay open while checks are off.
