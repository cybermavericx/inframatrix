# Exporting to Excel

**Export** on a list opens the field picker. Tick rows first and use **Export selected** to export only those.

1. **Available fields** (left): the record's own fields, and its related records, which open like folders (a payment's **Vendor** › **PoC email**, a server's **Environments** › **URL**). Use the search box to find a field.
2. **Fields to export** (right): the columns of the file, in order. Move them with ▲ ▼, remove with 🗑.
3. Choose **XLSX** (Excel) or **CSV**.
4. **Export**.

Save a set of fields you use often: type a name next to **Save**; later, **Load template…** picks it again.

## A readable report, or a file to re-import
- Leave **Import-friendly** **off** for a report: plain column headings, nothing extra.
- Turn **Import-friendly** **on** when you will change the file and import it back. It adds an **ID** column and the technical headings that **Import** reads, so re-importing **updates** these records instead of creating copies. It is always XLSX.

In the picker, a field marked **editable** is a link that import matches by name (pick an existing name). One marked **reference only** comes from a related record: it is in the file to help you, and it is never written back.

## Projects
**Projects → Export** gives one file with two tabs, **Projects** and **Environments**, linked by **projectId**. The Environments tab has a ready row for every project that has no environment yet, so you can fill them in and import the file back.

## The Reference tab
Files for import include a **Reference** tab: the names you can use in link columns (servers, vendors, clients…) and the allowed values of dropdown fields. Copy from there to avoid typos.
