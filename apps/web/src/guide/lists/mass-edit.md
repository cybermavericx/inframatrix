# Mass edit: one change on many records

**Mass edit** sets **one field** to **one value** on many records at once: move 20 environments to a new server, set 15 vendor services to DROPPED, deactivate several people.

1. Tick the records in the list (or filter first, then tick all).
2. **Mass edit** → choose the **Field** → enter the **New value**.
3. **Preview**: it shows how many **will change**, how many **already have this value**, and any that **can't take it**, with a few examples (old → new).
4. **Apply to …** and confirm.

## Rules
- **All or nothing**: if any selected record can't take the value, nothing is changed until you unselect those listed.
- At most **500** records at once.
- Needs **Editor** on that list. Every changed record shows the change in its history.
- On **Projects → By hosting**, mass edit changes environments; there you can also change an integration's value on many environments at once.
