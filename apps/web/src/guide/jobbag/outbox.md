# Outbox and Notifications

## Outbox: every e-mail the app sent
**JobBag → Outbox** keeps a copy of every e-mail: reminders, invites, password-setup links, e-mail alerts. Click one to read it as it was sent.

| Status | Means |
|---|---|
| **SENT** | Handed to the e-mail service |
| **STORED** | Not sent: the server has no e-mail service set up (or there was no recipient). The copy is kept here so nothing is lost |
| **FAILED** | The e-mail service refused it; the **Error** column says why |

> **Admin:** many **STORED** e-mails mean the server's e-mail settings (SendGrid or SMTP) are missing. That is set up by whoever runs the server (`DEPLOY.md`).

## Notifications: what the schedule did
**JobBag → Notifications** is the log of the app's own schedule:
- **REMINDER**: a reminder was sent, to whom, and whether it worked (checked every hour).
- **VENDOR_EXPIRY**: a renewable vendor service expires within 30 days (checked every night).
- **PAYMENT_DUE**: a payment is due within 30 days (checked every night).

**Run reminders now** runs the whole schedule at once (due reminders, expiring services, due payments) instead of waiting. Entries older than **90 days** are removed automatically (**Purge old (90d)** does it at once).

The expiry and due-payment entries are only listed here; they are not e-mailed. Use [reminders](guide:jobbag/reminders) for e-mails.
