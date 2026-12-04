# Adding people: create or invite

Open **Users** in the top bar. The form on the left is **Create or invite a user**; the list on the right shows everyone.

> **Admin:** the Users screen and the Activity Log need user administration ("Administration: Settings"). The first administrator gets it when the server is set up; it isn't one of the choices in the access picker below.

## Two ways to add a person
1. Enter their **Name** and **Email**.
2. Tick their **Modules (tabs)** and choose a level for each screen (see [Access levels](guide:access/levels)).
3. Tick **Require two-factor authentication** if they must use it.
4. Then either:
   - **Create user**: the account exists at once. Type a **Password**, or leave it blank and one is generated. Then select them in the list and click **Send password setup**, so they choose their own.
   - **Send invite**: they get an e-mail with a link to enter **Your name** and **Set a password**. When no e-mail service is set up, the app shows the link so you can send it yourself (in Teams, for example).

Invite and password-setup links work for **7 days**. After that, send a new one.

## Changing a person
Click **Edit** on their row: change the name, e-mail, modules, levels or the two-factor rule, then **Update user**. A blank password keeps the current one.

On each row:
- **Send setup**: e-mails them a link to set a new password (for a forgotten password).
- **History**: who changed what on this account, and when.

## Several people at once
Tick the rows, then:
- **Mass edit**: set one field for all of them, e.g. **Active (Y/N)** or **Two-factor required**.
- **Send password setup**: one link each. Any links that couldn't be e-mailed are shown with a **Copy** button.
- **Reset MFA**: for someone who lost their phone; they set up two-factor again at their next sign-in.
- **Remove MFA requirement**.

## When someone leaves
Select them → **Mass edit** → **Active (Y/N)** → **N** → **Preview** → **Apply**. A deactivated person can't sign in ("Account is disabled"), and everything they did stays in the history. People are deactivated, not deleted.

## Excel
**Export** lists the users (never their passwords). **Import** matches people by **e-mail**: an existing person gets the file's **name** and **Active (Y/N)**; a new e-mail becomes a new account with a generated password and **no modules**. Then give them access with **Edit**, and send them **Send password setup**.
