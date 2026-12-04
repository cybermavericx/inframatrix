# SSL problem and Site down for the same site

When a certificate is **expired, issued for another name, or untrusted**, browsers refuse to open the site without a warning. The uptime check does the same, so the site counts as **Down** and also has an **SSL certificate problem**. It is one cause shown twice.

Fix the certificate (renew it, install the one for this domain, or install the full chain). Then click **Check now**: both clear.

The detail tells you which: "CERT_HAS_EXPIRED", "Certificate does not match the host name", "self-signed certificate"…
