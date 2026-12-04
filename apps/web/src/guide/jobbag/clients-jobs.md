# Clients and Jobs

## Clients
A **client** is a customer we bill. **JobBag → Clients → + New**: **Name**, **Group**, **Email**, **Phone**, **Billing under**, **Billing address**, **TRN** and **Status** (active or inactive).

A client's details show **Services & billing**: every service billed to them, each period and its payment status. They come from the client's **incoming** [payments](guide:jobbag/payments); there is nothing else to link. **Billings** opens those payments as a list.

A client with payments can't be deleted (the message lists them): set it to inactive instead.

## Jobs
A **job** is a piece of work you want to track and be reminded about: a client request, a quote, a renewal to arrange.

**JobBag → Jobs → + New**:
- **Job name**, **Description** and **Job action / note** (what has to be done);
- **Vendor service** (its vendor is shown automatically) and **Client**, when it concerns them;
- **Requested by** and **Requester email**;
- **Status**: REQUEST_CREATED → QUOTE_CREATED → INVOICE_REQUESTED → INVOICE_CREATED → PAYMENT_RECEIVED → COMPLETED (or DROPPED).

Each job gets its own number. Open a job to add **reminders**, notes and attachments.
