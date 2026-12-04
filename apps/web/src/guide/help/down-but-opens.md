# A site is Down but opens in my browser

InfraMatrix checks from the **InfraMatrix server**, not from your computer. A site can be reachable for you and not from there. Common causes:
- **The site's firewall or security plugin blocks our server's IP** (rate limits, country blocks, bot protection). Allow the InfraMatrix server's IP.
- **The site is slow to answer**: more than 10 seconds counts as "Timed out". Look at the response times in **History**.
- **It answers with an error only to robots** (e.g. HTTP 503 or 429 from bot protection).
- **A certificate problem** your browser hides because of a cached exception: see [SSL and Down for the same site](guide:help/ssl-and-down).
- **The URL recorded is not the one you open** (e.g. `http` vs `https`, with or without `www`). Check the environment's URL.

Open **History** on the site to see the exact error of each check, then click **Check now** after a change.
