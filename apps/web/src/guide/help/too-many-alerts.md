# Too many alerts

- **Many sites at once** are already grouped (server, Cloudflare, our network): see [When many sites fail together](guide:monitoring/grouping). More than 5 alerts in one run arrive as **one summary card**.
- **Repeats**: click **I'm on it** on the incident, or change "Repeat the alert while still open" (or set it to Never).
- **Short blips**: raise "Failed checks in a row before a Down alert" (globally, or for one site).
- **Down, then Resolved**: each outage sends a Down card and, when it recovers, a Resolved card. Teams Workflows webhooks can only **post new** cards; they can't change a card that was already posted, so the Down card can't turn into "Up". To get only the Down cards, turn off **Send "Resolved" when a site recovers**.
- **Only outages**: tick **Outages only** on a route (no SSL, slow or DNS alerts on it).
- **At night**: set [Quiet hours](guide:alerts/quiet-hours).
- **Planned maintenance**: **Pause** the site.
- **A site you no longer run**: set its project to **Archived** (or another status that is not monitored), or **Edit → Monitor this site** off.
