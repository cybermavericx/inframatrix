# What is checked, and how often

Every **Live** environment that has a URL is monitored automatically, from the **InfraMatrix server**. Staging and UAT environments are listed too, but switched off (turn one on with **Edit → Monitor this site**).

![Monitoring → Sites, with the status filters and the site list (example data)](img/monitoring-sites.png)

## The checks
| Check | How often | What it looks at |
|---|---|---|
| Uptime | every **5 minutes** (the "Check every" rule) | Does the site answer, and how fast |
| SSL certificate | every hour | Is the certificate valid, and when does it expire |
| DNS | every hour | Does the domain point to the server recorded for it |

While a site is failing, it is re-checked **every minute** (the "While a site is failing, re-check every" rule), so a real outage is confirmed quickly and a recovery is seen at once.

## How the uptime check works
- InfraMatrix opens the URL like a browser would, following up to **5 redirects**, and waits at most **10 seconds** (the "Request timeout" rule).
- **Up** = the site answers with a normal page (HTTP 200–399), or with **401 / 403** (a login is required: shown as "▲ Up · login").
- **A failed check** = no answer, a timeout, an error page (404, 500…), a domain that no longer resolves, or a certificate the browser would refuse.
- Only `http` and `https` addresses on the normal ports (80 and 443) are checked. Internal or private addresses are never checked (shown as **Skipped**).

## On this page
- [Up, Down and failed checks](guide:monitoring/up-down)
- [When a site counts as slow](guide:monitoring/slow)
- [SSL: problem, expiring, changed](guide:monitoring/ssl)
- [DNS and Cloudflare](guide:monitoring/dns-cloudflare)
- [When many sites fail together](guide:monitoring/grouping)
