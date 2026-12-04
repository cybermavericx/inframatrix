-- Repair JSON columns that an Excel import stored as JSON *text* instead of a JSON object/array.
-- Cause (fixed in the same release): the generic import saved the exported cell text as-is, so MySQL kept
-- a JSON string like "{\"php\":\"8.3\"}" instead of the object {"php":"8.3"}. The app reads both, but
-- records made in the screens store objects; this makes every row the same.
-- Safe to re-run: it only touches values whose JSON type is STRING and whose text is itself valid JSON
-- (an object or array); anything else is left as it is. Run after the backup (DEPLOY.md).

UPDATE infra_integrations
   SET field_values = CAST(JSON_UNQUOTE(field_values) AS JSON)
 WHERE field_values IS NOT NULL
   AND JSON_TYPE(field_values) = 'STRING'
   AND JSON_VALID(JSON_UNQUOTE(field_values))
   AND JSON_TYPE(CAST(JSON_UNQUOTE(field_values) AS JSON)) IN ('OBJECT', 'ARRAY');

UPDATE infra_integration_types
   SET fields = CAST(JSON_UNQUOTE(fields) AS JSON)
 WHERE fields IS NOT NULL
   AND JSON_TYPE(fields) = 'STRING'
   AND JSON_VALID(JSON_UNQUOTE(fields))
   AND JSON_TYPE(CAST(JSON_UNQUOTE(fields) AS JSON)) IN ('OBJECT', 'ARRAY');

UPDATE infra_servers
   SET components = CAST(JSON_UNQUOTE(components) AS JSON)
 WHERE components IS NOT NULL
   AND JSON_TYPE(components) = 'STRING'
   AND JSON_VALID(JSON_UNQUOTE(components))
   AND JSON_TYPE(CAST(JSON_UNQUOTE(components) AS JSON)) IN ('OBJECT', 'ARRAY');
