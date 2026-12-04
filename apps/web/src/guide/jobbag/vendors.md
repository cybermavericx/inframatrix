# Vendors and their services

A **vendor** is a supplier we buy from (a hosting company, a software licence seller, a domain registrar). A **vendor service** is one thing we buy from them, with its cost and expiry.

The lesson **Add a vendor and its service** walks through both.

## Vendors
**JobBag → Vendors → + New**: **Vendor name**, the vendor's contact (**PoC name**, **PoC email**, **PoC phone**), **Description**, **Payment method** (CARD, CASH, CHEQUE, ONLINE), **Billing under**, **Address**, **TRN** (tax number) and **Status** (active or inactive).

Each vendor row can be expanded to show its **Services**. **Payments** opens every payment to that vendor.

## Vendor Services
**JobBag → Vendor Services → + New**:
| Field | What to enter |
|---|---|
| **Vendor** | Who we buy it from |
| **Service** | What it is, e.g. "Microsoft 365 Business, 25 users" |
| **Cost**, **Currency**, **Quantity**, **Frequency** | What it costs and how often |
| **Payment method (how)** | CARD, CASH, CHEQUE or ONLINE |
| **Start date**, **Expiry date** | Its term (the expiry can't be before the start) |
| **Renewable** | Y or N; when Y, choose the **Renewable type** (monthly, three months, one year…) or type your own |
| **Status** | CREATED, STARTED, EXPIRED or DROPPED |

A service's details show **Payments & client billing**: what we paid the vendor for it and what we billed clients for it, each one clickable.

## Expiry notices
Every night, a **renewable** service that expires within **30 days** is listed in **JobBag → Notifications** ("Vendor service expiring"), at most once a week per service. These notices are not e-mailed: to get an e-mail, add a [reminder](guide:jobbag/reminders) on the service.

## Deleting
A vendor with services or payments can't be deleted, and a service with payments can't either: the message lists them. Usually, set the **Status** to inactive (vendor) or DROPPED (service) instead.
