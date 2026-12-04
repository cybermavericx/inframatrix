# DNS and Cloudflare

Every hour InfraMatrix looks up each site's domain and compares the result with the **public IP of the server** recorded for that environment.

## The DNS badge
| Badge | Meaning |
|---|---|
| **Our server** | The domain points to the recorded server's IP. All good. |
| **Not ours** | The domain points somewhere else: another server, a gateway or load balancer, or the site moved. |
| **Cloudflare** | The site is behind Cloudflare (recorded), so its IP is Cloudflare's, as expected. |
| **No DNS** | The domain doesn't resolve (expired domain, DNS deleted). |
| **No server IP** | The environment's server has no public IP recorded, so DNS can't be compared. Add the IP on the server. |

An alert **"DNS does not point to our server"** is sent only when a site that pointed to our server **stops** doing so (a change). Sites that were never "ours" are shown, not alerted.

## Cloudflare checks
InfraMatrix knows a site is behind Cloudflare when its DNS is in Cloudflare's address ranges, or Cloudflare's header is seen in the answer.
- **Cloudflare not recorded**: the site is behind Cloudflare, but its environment has no Cloudflare integration. Add the integration, so the record is right.
- **Cloudflare not proxied**: the environment says Cloudflare, but the site is not behind it (the proxy is off, or DNS was moved away).

> **Admin:** which integration types count as "Cloudflare" is set in **Alert rules → Integration types that mean "behind a CDN/proxy"**.
