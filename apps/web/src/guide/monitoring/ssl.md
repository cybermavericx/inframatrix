# SSL: problem, expiring, changed

For every `https` site, the certificate is checked **every hour** (and when you click **Check now**).

## SSL problem
The certificate is a **problem** when any of these is true:
| Shown as | Meaning | What to do |
|---|---|---|
| Certificate expired | Its end date has passed | Renew it |
| Certificate does not match the host name | It was issued for a different domain | Install the certificate for this domain (often a missing `www.` or sub-domain) |
| Untrusted (self-signed, unknown issuer, incomplete chain) | Browsers show a warning | Use a certificate from a trusted issuer, and install the full chain |

The **"SSL certificate problem"** alert is sent and repeated while it lasts; it clears when a valid certificate is in place.

## SSL expiring
A warning **before** a certificate expires, at **30, 14, 7 and 1 days** before (the "SSL warning days" rule; a site can have its own days). Each threshold is alerted once.

## Certificate changed
A note when the certificate is replaced by **another issuer** while the old one still had more than 30 days left. Usually it is planned (e.g. moving to Cloudflare); if not, check it.

## Why the site may also show Down
A browser refuses an invalid certificate, so the uptime check does too: an expired or wrong certificate also makes the site **Down**. See [SSL and Down for the same site](guide:help/ssl-and-down).
