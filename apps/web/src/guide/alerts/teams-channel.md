# Set up a Teams channel for alerts

Alerts reach Teams through a **Workflows** webhook: a private address that posts cards into one channel. You need to be a member of the channel, and a Monitoring **Admin** in InfraMatrix.

## In Microsoft Teams
1. Open the channel that should receive alerts (create one, e.g. "Inframatrix - Alerts").
2. Click **•••** next to the channel name → **Workflows**.
3. Choose **Send webhook alerts to a channel**.
4. Give it a name, check the team and channel, and click **Save** / **Add workflow**.
5. **Copy the URL** it shows.
6. **Recommended:** in the Workflows app, open the workflow → **Edit** → add a **co-owner**. Otherwise alerts stop if the person who created it leaves the company.

![The Who gets alerts screen with a working Teams channel](img/who-gets-alerts.png)

## In InfraMatrix
1. **Infra → Monitoring → Who gets alerts → + Add channel**.
2. **Name**: as you'll recognise it (e.g. "Infra team").
3. **Workflows webhook URL**: paste the URL.
4. **Save**, then click **Send test**. A "Test message from InfraMatrix monitoring" card should appear in the channel.

> **Important:** a channel on its own receives nothing. Add a **route** to it: [Routes](guide:alerts/routes).

## Good to know
- The URL works like a password: it is stored encrypted and never shown again (only a short "webhook id"). To change it, use **Edit** and paste the new URL.
- Only Microsoft Workflows addresses are accepted (they end in `logic.azure.com` or `environment.api.powerplatform.com`).
- If a channel fails 3 times in a row, the page shows **"⚠ Alerts are not reaching"**, and it is retried every 15 minutes. After fixing it (e.g. the workflow was turned off), click **Send test**: the missed alerts go out on the next run.
- Teams accepts about 100 posts an hour per webhook; InfraMatrix sends at most 60 an hour per channel, and more than 5 alerts at once arrive as **one summary card**.
