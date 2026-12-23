# Healing entry page: Cloudflare Pages + D1

The page is `healing-input.html`. Its Pages Functions are in `functions/api/`, and `schema.sql` creates the table and indexes. The D1 binding name used by the functions is `HEALING_DB`.

## 1. Restrict access with Cloudflare Access

Create a Cloudflare Access self-hosted application for the Pages hostname, covering the whole site (or at minimum `/healing-input.html` and `/api/*`). Add an Allow policy limited to named email addresses or an organization identity group. Do not rely on hiding the URL or a client-side username field for access control. Test an allowed login and confirm an unapproved user is blocked.

Access must cover `/api/*` as well as the HTML pages. `functions/api/_middleware.js` checks the signed token (`Cf-Access-Jwt-Assertion`) that Access adds to each request, and rejects every API request without a valid one. Keep Preview deployments restricted too, or disable them for this project.

### Required settings for the sign-in check

Do this **before** deploying the code. Without both values the API refuses every request.

1. In **Zero Trust > Access controls > Applications**, edit the application that covers `/api/*`. Under **Additional settings**, copy the **Application Audience (AUD) Tag**.
2. Find your team domain, `https://YOUR-TEAM.cloudflareaccess.com`. It is the address shown in the browser while signing in to this site.
3. In **Workers & Pages**, open this Pages project, then **Settings > Variables and Secrets > Add**. For **Production**, add:
   - `TEAM_DOMAIN` = `https://YOUR-TEAM.cloudflareaccess.com`
   - `POLICY_AUD` = the AUD tag. If more than one Access application covers `/api/*`, separate their tags with commas.
4. Deploy. The values only apply to deployments made after they are saved.

The AUD tag changes if the Access application is deleted and created again; update `POLICY_AUD` if that happens.

### Add another email address

1. Sign in to the Cloudflare dashboard and select the account that owns this site.
2. Open **Zero Trust → Access controls → Applications** (some dashboard versions show **Access → Applications**).
3. Open the self-hosted application protecting this Pages hostname.
4. Open its **Policies** tab and edit the existing **Allow** policy. If there is no suitable policy, choose **Add a policy**, name it (for example, `Healing team`), and set **Action** to **Allow**.
5. Under **Include**, choose **Emails**, then add each permitted full email address as a separate value. Keep any existing permitted addresses when adding new ones.
6. Save the policy/application changes. If the dashboard presents a separate **Save** or **Deploy** button, select it too.
7. Test by opening the protected URL in a private browser window and signing in with one of the newly allowed addresses. Also verify that an address not in the policy is denied.

Use individual addresses for a small team. For a larger or changing team, use a managed identity-provider group where available, then maintain membership in that group. Do not use a broad email-domain match unless every account in that domain should have access.

### Protect additional pages

Access applications match hostnames and URL path patterns. To protect more pages on this same site:

1. In **Zero Trust → Access controls → Applications**, open the self-hosted application for the Pages hostname.
2. Edit its **Application domain** or **Public hostname** entry. Keep the hostname unchanged and add the desired path in the **Path** field, such as `/healing-input.html`.
3. For this healing tool, ensure the protected paths include `/healing-input.html` and `/api/*`. The API path is required because the page sends its data requests there.
4. Add each other private page as another hostname/path entry in this same application, or create a separate self-hosted application for it. Existing healing pages include `/healing-pdf.html`; use the exact path when only one page should be private. The report page also calls `/api/healing-report`, so include `/api/*` in the protected paths.
5. Keep the Allow policy attached to every protected path/application. Save the changes.
6. Test each page while signed out, with an allowed account, and with an unapproved account. Confirm both the page and its API requests are protected.

If the intent is to restrict the entire website, use the site hostname with path `/*` (or leave the path blank if the dashboard treats that as the whole hostname). This also gates public pages on that hostname, so use individual paths when only selected pages should require sign-in. Pages deployments may use separate Preview hostnames; protect those hostnames too or turn off Preview deployments.

## 2. Create and initialize the database

In Cloudflare Dashboard, open **Workers & Pages → D1 SQL Database → Create database**. Name it, for example, `healing-log`. Open its **Console**, paste the contents of `schema.sql`, and run it.

Alternatively, with Wrangler installed and authenticated, run these commands from the repository root (replace `healing-log` if you chose another name):

```sh
npx wrangler d1 create healing-log
npx wrangler d1 execute healing-log --remote --file=./schema.sql
```

The first command prints the database UUID; keep it for the binding configuration.

## 3. Bind D1 to the Pages project

In the Cloudflare Pages project, open **Settings → Functions → D1 database bindings → Add binding**. Set the variable name to exactly `HEALING_DB` and select the `healing-log` database. Add the binding for both **Production** and **Preview** if you use preview deployments. Redeploy after saving the binding.

## 4. Deploy the project

Keep the existing Pages build configuration that publishes the repository root. Pages Functions are discovered from the root-level `functions/` directory when deploying through the Pages Git integration. Commit and push the new page, `functions/api/`, and `schema.sql`; Cloudflare will build and deploy them. Then open:

```text
https://YOUR-PAGES-DOMAIN/healing-input.html
```

For local development, add a `wrangler.toml` (or `wrangler.jsonc`) at the repository root with your database UUID:

```toml
name = "your-pages-project-name"
compatibility_date = "2026-12-16"
pages_build_output_dir = "."

[[ d1_databases ]]
binding = "HEALING_DB"
database_name = "healing-log"
database_id = "PASTE-DATABASE-UUID-HERE"
```

Then run `npx wrangler pages dev .`. A local D1 database can be initialized with `npx wrangler d1 execute healing-log --local --file=./schema.sql`.

## Data and behavior

- `GET /api/patients` returns distinct patient names already recorded. The searchable patient field also accepts a new name.
- `GET /api/healers` returns distinct healer names already recorded. The searchable healer field also accepts a new name.
- Healing reports for the current and previous calendar month can be replaced normally. Older months are read-only for fetching and printing; adding, changing, deleting or restoring their records requires signing in with an admin email, listed in `functions/_admin.js`. `POST /api/entries` never accepts an older month. The API enforces these rules.
- `POST /api/entries` validates and inserts a healing record. `submitted_by` stores the authenticated email address from Cloudflare Access, never a value supplied by the browser. The submitted timestamp is generated by the server as `DD/MM/YYYY HH:MM:SS` in UTC; the healing date is stored as `YYYY-MM-DD`.
- The healer and rate selections are remembered in that browser using local storage. The date defaults to the first day of the previous month when the page opens or the healer changes, and remains the submitted date after a successful entry.
- Custom healer names and custom positive integer rates are supported. Healing count is restricted to 1–10.
- The database currently contains only entries submitted after setup; import historic data separately if you need prior patients in the dropdown.

## Updating an existing database

`CREATE TABLE IF NOT EXISTS` does not add columns to an existing D1 table. If you already created the table using the earlier schema, run this migration once in the D1 console or with Wrangler:

```sql
ALTER TABLE healing_entries ADD COLUMN submitted_by TEXT;
```

This leaves historical rows with `NULL` submitters; new submissions will record the authenticated email. On a new database, use the updated `schema.sql`, where `submitted_by` is required.
