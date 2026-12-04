# Importing from Excel

**Import** on a list (needs Editor) reads an **.xlsx** file and adds or updates many records at once. It is recorded in each record's history, like a change by hand.

## The safe way: export, change, import
1. **Export** with **Import-friendly** on (see [Exporting to Excel](guide:lists/export)), with the fields you want to change.
2. Change the file in Excel. Add new rows at the bottom with their **ID** cell left empty.
3. **Import** the file.

The result says, for example, **Imported: 3 created, 40 updated, 2 skipped**, followed by the reason for each skipped row.

## How rows are matched
- A row with an **ID** (from an import-friendly export) **updates** that record.
- A row without one **creates** a new record. Servers, git providers and integration types are matched by their **name** instead, so a name that already exists updates it.
- **Users** are matched by e-mail (see [Adding people](guide:access/people#excel)).
- **Projects and environments** use the two-tab file: an environment is linked to its project by **projectId** (or the project name), and the same environment twice is kept once.
- Only the columns in the file are changed. A column you deleted from the file leaves that field as it is.

## Link columns (names)
Columns such as a payment's vendor or an environment's server hold a **name**. The name must match an existing record exactly (copy it from the **Reference** tab):
- a name that matches **nothing** blocks the row ("not found"), so a typo never clears a real link;
- a name that matches **two** records blocks the row too (it would be a guess);
- a required link left blank (e.g. an environment's project) skips the row.

If rows are skipped, see [An import row was skipped](guide:help/import-skipped).
