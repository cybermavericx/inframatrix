# When many sites fail together

When many sites fail at once, the cause is usually one thing: a server, Cloudflare, or our own network. InfraMatrix recognises this and sends **one alert for the group** instead of one per site.

## A server is likely down
When **at least 50 %** of a server's checked sites, and **at least 2** of them, are Down at the same time:
- one **"Server likely down"** alert, listing the sites that are down and the sites still up, with a **Likely cause** line;
- the sites show **"▼ Down · server"**, and a warning line names the server at the top of Monitoring;
- when one site of a server starts failing, the server's other sites are **re-checked straight away**, so the group is seen as one event.

When the server recovers, you get one "Resolved". A site that is **still** down after that is alerted on its own: it is a real problem with that site.

## Cloudflare is likely down
When **at least 50 %** of the sites behind Cloudflare (at least **3**, on **2 or more servers**) fail **at Cloudflare itself** (no answer, or Cloudflare's own error page), you get one **"Cloudflare likely down"** alert. It also quotes Cloudflare's public status page (e.g. "Partial System Outage").

> **Note:** Cloudflare errors **520–530** ("Web server is down", "Connection timed out"…) mean Cloudflare couldn't reach **our server**. They count as a server problem, not a Cloudflare one.

## "Is it us?"
When **at least 50 %** of the sites that were healthy fail in the same run, the problem is most likely **our own network**, not the sites. InfraMatrix opens a **"Monitor network problem"** notice (sent only to "All sites" routes) and does **not count** those failures, so no site is marked Down for them. Checks continue; when the network is back, the notice closes.

## Order
When several apply, the broadest one wins: our network → Cloudflare → server → the single site.

All three percentages are rules you can change: see [Alert rules](guide:alerts/alert-rules).
