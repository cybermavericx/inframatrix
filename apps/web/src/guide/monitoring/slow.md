# When a site counts as slow

Each site has its **own normal speed**: the middle value (median) of its successful response times over the **last 7 days**. It is recalculated every hour once the site has at least **12** checks, so a brand-new site is not judged slow in its first hours.

## The rule
A check is **slow** when the response takes longer than:
- **3 × the site's normal** (the "Slow alert" rule: 2× to 10×, or Off), **and**
- at least **1 second** (so a fast site going from 100 ms to 400 ms is not flagged).

The **"Site slow"** alert is sent after **3 slow checks in a row**. It clears by itself at the first normal check, with no Resolved message.

## Example
A site normally answers in about 430 ms. The limit is 3 × 430 = 1,290 ms. It answers in 4,294 ms three times in a row → "Site slow". The next check at 500 ms clears it.

> **Tip:** "Slow" is often the first sign of a problem on the server (CPU, disk, database). Check the other sites on the same server: if several are slow, look at the server.
