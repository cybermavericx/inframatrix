# Payments: paying vendors and billing clients

A **payment** is one amount, for one period. It is also what links a service, its vendor and a client: there is no separate "billing" record.

| Direction | Means | Fill in |
|---|---|---|
| **outgoing** | We pay a vendor | **For service**, **Vendor (pay to)** |
| **incoming** | We bill a client | **For service**, **Client (paid by)** |

The lesson **Record a payment or bill a client** walks through one.

## The fields
- **Amount**, **Currency**, **Payment method (how)**, **For what** (a short description).
- **Repeats**: ONE_TIME, WEEKLY, MONTHLY, QUARTERLY, HALF_YEARLY, YEARLY, or CUSTOM with **Every N months**.
- **Contract ends**: for a repeating payment, the last date it repeats to. Blank = it repeats forever.
- **Period from**, **Period to**: the period this payment covers.
- **Due date**, **Paid date**, **Status** (due, paid, overdue, cancelled).

> **Tip:** enter **Period from** and **Repeats** first. If **Period to** and **Due date** are empty, they are filled in for you: the period runs one cycle (01 Jan, MONTHLY → 31 Jan) and the due date is the end of the period. Change them if they differ; your own dates are never overwritten.

## Repeating payments: two ways
Choose one per contract.

### 1. Pay as you go: Mark paid
Click **Mark paid** when a payment is made. It is set to **paid** with today's date and, if it repeats, **the next payment is created**:
- its **due date** is one cycle after the day it was paid (due 1 Jan, paid 2 Jan, monthly → next due 2 Feb);
- its **period** continues from the day after this one's **Period to**, one cycle long;
- nothing is created after **Contract ends**.

So there is always exactly one open payment per contract, and every paid one stays as history.

### 2. The whole contract at once: Generate schedule
On a new repeating payment that has **Contract ends**, **Generate schedule** creates **every** cycle up to the contract end, each with its own period and due date, one cycle apart from the first. Mark each one paid when it is paid; that never adds extra cycles. Use this when you want to see every future payment now.

## Overdue and due-soon
- **Status** doesn't change to **overdue** by itself: set it when you want the payment to stand out.
- Every night, payments that are **due** within **30 days** are listed in **JobBag → Notifications** ("Payment due"), at most once a week each. They are not e-mailed: add a [reminder](guide:jobbag/reminders) on the payment for that.

## Finding payments
The list shows direction, vendor, client, amount, due date, how it repeats and status. Use **Filter & group**, e.g. every **due** outgoing payment in the next month grouped by vendor. A vendor's, service's or client's details list their own payments.

Deleting a payment needs Payments **Admin**.
