# An import row was skipped

After an import, each skipped row is listed with its row number and the reason. Fix the row in the file and import it again; rows that were already imported are only updated, never duplicated, if you kept the **ID** column.

| The message says | Cause | Fix |
|---|---|---|
| **… "name" not found** | A link column (server, vendor, client, project…) holds a name that matches no record, often a typo or extra space | Copy the exact name from the **Reference** tab, or create that record first |
| **matches more than one** | Two records have that name, so the row would be a guess | Rename one of them, or (for environments) use **projectId** |
| **… is required (blank)** | A required link is empty, e.g. an environment without its project | Fill it in |
| **missing required field(s)** | A required field of a new record is empty, e.g. a server without its name | Fill it in |
| **not valid JSON** | A cell meant for structured data was changed by hand | Export it again and copy the cell as it was |
| **email is required** (Users) | A user row has no e-mail | Fill it in |

> **Tip:** the list shows the first errors only. If there are many, fix those, import again, and the next ones show.

If the row's values are right but it still fails, check that you have **Editor** on that list and **Viewer** on the lists its links point to.
