# Finding records: search, filters, grouping, sorting

Every list (Servers, Projects, Vendors, Payments…) has the same tools above the table.

## Search
Type in the search box (or press [[/]]): it searches the columns of the list, e.g. a project name, a server's IP or a URL.

## Sorting
Click a column heading: A→Z (or smallest first), click again for Z→A, a third time for the usual order. Rows with the same value keep the usual order, so on Monitoring, sorting by **Server** keeps each server's Down sites on top.

## Quick filter and Group by
- **Quick filter** filters the rows by what the columns show, e.g. Status is "due".
- **Group by…** groups the rows by one column, with a count per group.

## Filter & group (any field, related records too)
**Filter & group** (or press [[F]]) filters on **any** field of the record and of its related records, not only the columns shown:
1. **+ Condition** → pick a field. Related records open like folders: **Server** › **Provider**, **Environments (any)** › **URL**, **Integrations** › **PHP** › version.
2. Pick how to compare:
   - text: **is**, **is not**, **is any of**, **is none of**, **contains**, **does not contain**, **starts with**, **is empty**, **is set**;
   - numbers and dates: **=**, **≠**, **>**, **≥**, **<**, **≤**, **between**;
   - versions: **version =**, **in line** (8.3 matches 8.3.x), **older than**, **newer than**…, and **status is** (current, outdated, EOL).
3. Add more conditions; choose whether **all** or **any** must match, and group conditions.
4. **+ Conditions on one related record…**: all of them must be true for the **same** related record (e.g. the same environment is live **and** on PHP older than 8.3).
5. **Group by**: up to 3 levels (e.g. by server, then by PHP version).
6. **Apply**.

The button then shows how many rules and groups are active; **Clear** removes them. The filter is part of the page address, so you can copy the link and send it to someone with access.

Example: every live site on PHP older than 8.3, grouped by server: **Projects → By hosting → Filter & group** → Type is live, Integrations › PHP › version **older than** 8.3 → Group by Server.

> **Note:** a filter matching more than 10,000 records stops with "Over 10,000 matches — narrow the filter."
