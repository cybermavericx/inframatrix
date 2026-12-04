# E-mail alerts

E-mail alerts are **off** by default. When on, the same routes also e-mail: a route to a person e-mails that person, and a route to a reminder group e-mails its members.

## Turn it on
**Infra → Monitoring → Alert rules → E-mail alerts** (Monitoring Admin).

> **Admin:** e-mails go out only if the server has a mail provider set up (SendGrid or SMTP, in the server's settings; see `DEPLOY.md`). Without one, every e-mail is still recorded in **JobBag → Outbox**, where you can see what would have been sent.
