# "DNS not our server" (Not ours)

The domain points to an IP that is not the **public IP** recorded on the environment's server. Check, in this order:
1. **The server's public IP** on **Infra → Servers** is right and filled in.
2. **The environment's server** is the right one (a site that moved to another server needs its environment changed).
3. **Behind Cloudflare?** Record a Cloudflare integration on the environment, and make sure your Cloudflare integration type is set in **Alert rules → Integration types that mean "behind a CDN/proxy"**. The badge then shows **Cloudflare**.
4. **Behind a gateway or load balancer** (Azure Application Gateway, a load balancer…): the domain points to the gateway, so "Not ours" is expected. It is shown, not alerted, unless the site **used to** point to our server.
