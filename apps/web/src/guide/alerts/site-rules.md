# A site's own rules, pausing and Check now

Every site follows the global [Alert rules](guide:alerts/alert-rules), unless you change it for that site: **Monitoring → the site's Edit** (Monitoring Editor or Admin).
| Setting | Use it for |
|---|---|
| **Monitor this site** | Turn checking on or off for this site |
| **Check every** | A different interval (2, 5, 10, 15, 30 or 60 minutes) |
| **Failed checks in a row before "Down" alert** | Alert faster (1) or slower (up to 10) for this site |
| **While failing, re-check every** | 1, 2, 5, 10 or 15 minutes |
| **SSL warning days** | Its own warning days before the certificate expires |
| **Pause until** | Planned maintenance: no checks and no alerts until that date and time (at most 90 days) |

The first option in each list shows the global value (e.g. "5 min"): choosing it means "follow the global rule".

## Check now
**Check now** checks the site this minute: uptime, SSL and DNS. Use it after a fix. Limits: once a minute per site, 30 times an hour per person. Not available for sites of a project that is not monitored.
