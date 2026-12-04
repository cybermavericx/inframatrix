# Alert rules: every setting

**Infra → Monitoring → Alert rules** (changes: Monitoring Admin; every change is in the Activity log).

![Alert rules (example)](img/alert-rules.png)
| Setting | Default | What it does |
|---|---|---|
| Check every | 5 min | How often each site's uptime is checked (2, 5, 10, 15, 30 or 60 min) |
| Failed checks in a row before a "Down" alert | 3 | 1 to 10. Higher = fewer false alarms, slower alerts |
| While a site is failing, re-check every | 1 min | 1, 2, 5, 10 or 15 min |
| Request timeout (seconds) | 10 | 5 to 30. Longer than this = "Timed out" |
| Slow alert: slower than N × the site's normal | 3× | 2× to 10×, or Off. See [When a site counts as slow](guide:monitoring/slow) |
| SSL warning days | 30, 14, 7, 1 | Up to 8 values, 1 to 90 days before expiry |
| Repeat the alert while still open | every 6 h | 1 to 24 h, or Never |
| "Is it us?" guard | 50 % | 20 to 100. See [When many sites fail together](guide:monitoring/grouping) |
| Server outage | 50 % | 0 = off; 100 = only when every site of the server is down |
| Cloudflare outage | 50 % | 0 = off |
| Send "Resolved" when a site recovers | On | The "Resolved" message after a Down alert |
| Quiet hours from / to | none | See [Quiet hours](guide:alerts/quiet-hours) |
| E-mail alerts | Off | See [E-mail alerts](guide:alerts/email) |
| Integration types that mean "behind a CDN/proxy" | none | Your Cloudflare integration type(s); see [DNS and Cloudflare](guide:monitoring/dns-cloudflare) |
