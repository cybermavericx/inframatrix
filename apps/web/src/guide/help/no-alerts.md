# "I'm not getting alerts"

Go through these in order.

1. **Is there a route?** **Monitoring → Who gets alerts → Routes**. With no routes, the page says so, and nobody is alerted.
2. **Does the route reach a working place?**
   - To a **Teams channel**: the channel is listed under Teams channels, shows **✓ Working**, and **Send test** arrives in Teams.
   - To a **person**: with **E-mail alerts** off, a person only gets alerts in their own Teams chat. If they have not connected **My Teams chat**, the route reaches **nobody**. Fix: connect their chat, turn e-mail on, or route to a channel instead.
   - To a **reminder group**: only by e-mail, so e-mail alerts must be on.
3. **Is the route on, and for the right alerts?** Its **On** box is ticked; **Outages only** routes don't get SSL, slow or DNS alerts.
4. **Is the channel failing?** A "⚠ Alerts are not reaching" warning means the workflow was turned off, deleted, or its owner left. Fix it in Teams (or create a new workflow and **Edit** the channel's URL), then **Send test**.
5. **Quiet hours?** Alerts are held during quiet hours and sent when they end.
6. **Is the site checked at all?** Paused, Not monitored, Skipped and "Project not monitored" sites never alert.
7. **Was it acknowledged?** "I'm on it" stops the repeats (not the first alert).
8. **E-mail only:** without a mail provider on the server, e-mails are only recorded in **JobBag → Outbox**.

> **Tip:** alerts that could not be delivered are not lost. As soon as a route can deliver, the open ones are sent (as one summary card when there are more than 5).
