# Reminders and Reminder Groups

A **reminder** e-mails people at a set time about a record: a payment to make, a service to renew, a client to bill, a job to follow up.

## Adding a reminder
Open the record (a payment, vendor service, vendor, client, job, environment…) → **Reminders** → **+ Add reminder**:
| Field | What to enter |
|---|---|
| **Title** | e.g. "Renew SSL certificate" (it becomes the e-mail subject) |
| **Remind on** | The date and time to send it |
| **Repeat** | NONE, WEEKLY, MONTHLY or YEARLY |
| **Message** | What has to be done |
| **Recipients — users** | People in InfraMatrix |
| **Recipients — groups** | Reminder groups (see below) |
| **Extra emails** | Other addresses, separated by commas |

## What happens next
1. **Waiting**: until the **Remind on** time. Reminders are checked **every hour**, so one is sent within the hour after its time.
2. **Due**: the e-mail went to every recipient (each person once, even if they are in two groups). The reminder now waits for someone to deal with it.
3. **Resolved**: click **Resolve**, write what was done in the **Resolution note**, and **Resolve**. Use **Mark pending** for "handled, waiting for confirmation".

A **repeating** reminder creates the next one when it is resolved: resolve this month's, and next month's appears, one repeat after the scheduled time. A reminder that is never resolved doesn't repeat.

## The Reminders list
**JobBag → Reminders** lists every reminder on every record, with its status. Filter by status to see what is due, and **Resolve** from the list.

## Reminder Groups
**JobBag → Reminder Groups → + New**: a **Group name**, a **Description** and its **Members**. Choose the group on a reminder instead of picking people one by one; changing the members changes who gets every reminder that uses the group. Reminder groups can also receive [Monitoring alerts](guide:alerts/routes) by e-mail.

## When no e-mail arrives
Every reminder e-mail is in **JobBag → Outbox**. If the server has no e-mail service set up, it is **STORED** there instead of sent: see [Outbox and Notifications](guide:jobbag/outbox).
