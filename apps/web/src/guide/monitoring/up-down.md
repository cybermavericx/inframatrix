# Up, Down and failed checks

## When a site becomes Down
One failed check is not enough: networks have blips. A site becomes **Down** after **3 failed checks in a row** (the "Failed checks in a row before a Down alert" rule; 1 to 10). Because failing sites are re-checked every minute, that takes about 2–3 minutes. Then the Down alert is sent.

While it is failing but not yet Down, the site shows "… Checking · 2 failed" or "▲ Up · 1 failed".

## When it comes back
The first successful check makes the site **Up** again. If the Down alert was sent, a **"Resolved"** message follows with how long it was down (the "Send Resolved when a site recovers" rule, on by default).

## The reason
The list and the alert show why it failed, for example:
| Reason | Meaning |
|---|---|
| TIMEOUT: Timed out | No answer within 10 seconds |
| HTTP 500 / 502 / 503 | The site answered with an error page |
| ECONNRESET / ECONNREFUSED | The connection was cut or refused |
| Host name does not resolve | The domain has no DNS (often an expired domain) |
| CERT_HAS_EXPIRED, … SELF_SIGNED … | The certificate is invalid: see [SSL and Down for the same site](guide:help/ssl-and-down) |

Open **History** on the site for every check and incident of the last 7 days.

## Redirects to another domain
If a site that used to stay on its own domain suddenly ends up on another domain (e.g. a parking page), you get one **"Redirects to another domain"** alert. A site that always redirected elsewhere is not alerted.
