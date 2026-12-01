# DealBhaiya

An India-wide property marketplace with Jaipur as the primary market. The public website, administrator application and Express API are separate projects. They communicate over HTTP; application source code is not imported across these folders.

## Projects

    frontend/   Public Next.js website (port 5173)
    Admin/      Independent Next.js administration app (port 5174)
    backend/    Express APIs, authentication, CMS, storage and validation (port 5003)

Each folder has its own package.json and dependencies. Install with npm.cmd install separately in all three folders.

## Development

Run each command in its own terminal:

    cd backend
    npm.cmd run dev

    cd frontend
    npm.cmd run dev

    cd Admin
    npm.cmd run dev

Website: http://localhost:5173
Admin: http://localhost:5174 (redirects to /admin on the admin app)
API: http://localhost:5003/api/health

Backend `npm.cmd run dev` and `npm.cmd start` require MongoDB and refuse to start if the connection fails. Use `npm.cmd run dev:local` explicitly for an offline preview; preview changes are saved in `backend/data/local-preview`, not Atlas. Run `npm.cmd run db:check` to check the Atlas connection. The Admin dashboard and `/api/health` identify the active storage mode. Stop the current API before switching modes.

The website's /admin link redirects to the separate admin origin. Admin runs independently of frontend. Neither app starts or proxies the other's server. Repeating a dev command recognizes only that project's running Next instance; an unrelated occupied port is reported without stopping it.

## Production

Run npm.cmd run build and npm.cmd start separately in frontend and admin. Run npm.cmd start in backend. Both Next apps need a Node.js server; neither is a static export. Use npm.cmd on Windows when PowerShell blocks npm.ps1.

Install build dependencies with npm.cmd ci --include=dev before building either Next app. Next.js, React, React DOM and tailwind-merge are runtime dependencies; Tailwind/PostCSS, formatting and lint tools are development dependencies. After building, a runtime-only installation can omit development dependencies. Keep package-lock.json: it pins the indirect dependencies required by these packages.

## Essential project files

- `package.json`: dependencies and run/build/test commands. Each app has its own file because it runs independently.
- `package-lock.json`: exact installed dependency versions for repeatable installs.
- `next.config.mjs`: Next.js routing and build settings.
- `postcss.config.mjs`: Tailwind CSS compilation.
- `.env`: private local connection settings; `.env.example` documents the required variable names.

Installed dependencies are all referenced by source, build configuration or development commands. Unused path-alias configurations have been removed.

## Environment

- backend/.env: API PORT, SITE_URL, FRONTEND_URL, ADMIN_URL, JWT_SECRET, optional DATA_DIR, MONGODB_URI, MONGODB_DB, ADMIN_USERNAME and ADMIN_PASSWORD. Keep the Atlas connection string in this backend environment file.
- frontend/.env.local: API_ORIGIN, canonical SITE_URL and ADMIN_URL for the admin redirect.
- Admin/.env: API_ORIGIN and WEBSITE_URL for links to the public website. No administrator password is stored in this app.

Examples are included in each folder. Restart the API after changing credentials. Use final HTTPS origins in production and set ADMIN_URL before building the public frontend. Never use NEXT_PUBLIC variables for secrets.

For local development, both `Admin/.env` and `frontend/.env.local` use `API_ORIGIN=http://localhost:5003` so administrator edits and public reads reach the same API/database. Set both to the same production API origin when deploying.

Public website tabs subscribe to `/api/site/events`. After a successful database save changes public content or inventory, the API sends an opaque update notification. Open tabs reload CMS content, listings, property details and server-rendered metadata without a manual page refresh. Hidden tabs reconnect and synchronize when opened again; the existing 30-second polling remains a fallback. Production reverse proxies must allow streaming responses without buffering this endpoint. This event broadcaster serves a single API process; multiple API replicas need a shared event transport.

The normal backend entry point (`node server.js`, `npm run dev`, or `npm start`) requires MongoDB. Only the explicit `--local-preview` development mode uses a local JSON store. Signups, account categories, password hashes, successful login timestamps, property ownership, property details and enquiries are committed to Atlas before a successful response. Existing MongoDB data takes precedence over older local seed files.

Atlas stores application records in separate collections in the `dealbhaiya` database:

| Data | Collections |
| --- | --- |
| Buyer accounts and auth history | `buyer_accounts`, `buyer_signups`, `buyer_logins` |
| Owner accounts and auth history | `owner_accounts`, `owner_signups`, `owner_logins` |
| Dealer / Builder accounts and auth history | `dealer_accounts`, `dealer_signups`, `dealer_logins` |
| Administrator and older uncategorized accounts | `admin_accounts`, `admin_logins`, `unassigned_accounts` and corresponding auth history collections |
| Listings, enquiries, visits and offers | `properties`, `enquiries`, `site_visits`, `property_offers` |
| Account profiles and private tools | `advertiser_profiles`, `saved_properties`, `saved_searches`, `recent_views`, `recent_searches`, `property_notes`, `buyer_preferences` |
| Website CMS | `website_settings`, `cms_pages`, `navigation_links`, `home_banners`, `localities`, `services`, `faqs` |
| Audit, reviews and market data | `admin_audit`, `locality_reviews`, `market_history`, `price_trend_history`, `market_searches` |
| Versions and application settings | `app_metadata`, `app_settings` |

Each account and listing has its own document. Auth history references the account ID and never copies passwords or password hashes. Account collections preserve the existing password hashes. Older signup records are marked `existing-account`; only the last known historical login is imported, marked `last-known-login`.

On first startup, the backend migrates the old `marketplace_state` document in a MongoDB transaction, preserves its original snapshot in `migration_backups` (`_id: marketplace-v1`), and replaces the old document with a migration pointer. All later reads and writes use the separate collections. Updates across account, property, enquiry and CMS collections commit together; failures cannot report partial saves as successful. A shared revision prevents stale API processes from overwriting later changes. Use a single API writer process; direct Atlas edits require restarting it to reload the snapshot.

Admin Overview shows database counts read directly from MongoDB, the saved revision, last save time, and the per-collection saved counts. Refresh the Atlas Data Explorer collection list to see the new collections.

`npm.cmd run db:check` reports the configured database's saved counts without exposing account details. `npm.cmd run db:verify` tests the legacy migration, signup/login for all three account types, listing ownership, enquiries, CMS and private-tool edits, account category changes, repeated restarts and transaction rollback against Atlas in a unique temporary database. It removes only that temporary database afterward and does not write to the application database.

## Reading the code

Search results (including homepage inline searches) and property detail pages include **Related to your search**. Suggestions are calculated from the current available inventory and the active search's location, purpose, type, bedrooms and budget; the search context is retained in memory when opening a property. Nearest links use property/GPS pins and straight-line distances, with a clearly labelled matching-listing-pin reference for text searches. Without pins, locality matches are labelled as such. Other explicit feature filters remain respected, and unavailable/sample listings are excluded. Full page visits use the opened property's location and a comparable price range. GPS coordinates are not persisted by this feature.

Property listing forms in both apps include **More about & specifications**. The `moreDetails` field on each MongoDB property stores the extended About text, overview label/value rows, and titled specification sections. The public **More about** and **Interiors and other specifications** controls open a right-side dialog with About Project and Specifications tabs, independent scrolling, keyboard navigation, Escape/close support and a fixed enquiry button. Older listings use their description and known property facts until custom details are supplied. Omitting `moreDetails` in an API edit preserves saved content; supplying an empty object clears the custom details.

| Project | Start here | Responsibilities |
| --- | --- | --- |
| frontend | src/app/layout.js | Public routes and property pages |
| backend | server.js ? app.js | Startup, API routes, validation and MongoDB storage |
| Admin | components/AdminPortal.js | Admin navigation, forms and content management |

Configuration lives in each project's existing config files. Property photo dialogs share one implementation in PropertyGallery.js. PropertyPageEditor.js contains both per-listing and global Admin page settings. Runtime data and uploads are stored separately from source code.

## Code layout

Frontend: `src/app` defines routes, `src/components` contains page UI, `src/hooks` and `src/context` hold browser state, and `src/server` reads the backend and builds metadata. Tailwind utilities handle shared styling; named CSS modules style the footer and loan calculator. Start with `src/app/layout.js` ? `WebsiteLayout.js` ? the page component.

Admin: `app/admin/page.js` is the dashboard entry; `next.config.mjs` maps dashboard section URLs to it. `proxy.js` forwards API and upload requests; components/AdminPortal.js composes administrator sign-in and the dashboard. All admin UI lives in components; context, hooks and lib handle admin state, sessions and actions. Admin uses its own Tailwind setup, with only theme tokens in styles/tailwind.css. Admin never imports frontend components, CSS or hooks.

Start reading the public website in src/app/layout.js, which loads src/components/WebsiteLayout.js. That component wraps the shared state, navigation, footer and dialogs. Each route then renders its clearly named UI: HomePage, PropertyListings, PropertyDetails, AccountDashboard or ContentPage. AuthenticationForm, PropertyListingForm, PropertyEnquiryForm and HomeLoanCalculator each contain one form's behavior. LocationSelector handles city/GPS selection; PropertySearch handles listing searches. The single public logo lives in frontend/public.

The folders inside src/app define URLs: properties is the listings page, property/[id] is one property's details, account is the account dashboard, saved is favourites, and [slug] loads a published content page. `src/proxy.js` forwards API and upload requests to the backend. Only app-owned API endpoints, such as runtime identity and the PDF worker, have folders under `src/app/api`. Dynamic property and content-page folders remain because their URLs use IDs and slugs.

Both Next.js apps use .js for pages, layouts, components and context providers. JSX markup inside these JavaScript files is compiled by Next.js; .jsx is also supported by the framework, but this project uses one consistent .js naming convention. Route pages and layouts render on the server by default. Interactive screens/providers declare "use client", and their imported components share that client boundary. Navigation uses next/link and next/navigation rather than a separate SPA router.

Responsive sizes and hover/focus states use Tailwind utilities in both apps. Utility strings contain complete class names so Tailwind can detect them at build time. Named JavaScript constants keep large class lists out of JSX without introducing custom CSS selectors. The cn helper uses tailwind-merge to resolve conditional utility conflicts. Banner height values from the API are passed as CSS custom properties and consumed by Tailwind height utilities.

Backend: server.js remains a small entry point. app.js wires routes and middleware. routes contains public and admin APIs; services contains storage, sessions, listing validation, CMS validation and administrator authentication. config/siteDefaults.json supplies initial CMS content. utils/search.js performs API search without importing frontend code. scripts/make-admin.js is an optional account-promotion helper. Tests for API and administrative permissions are in backend/tests.

## Functionality and dynamic content

All public content/inventory comes from APIs. Admin manages properties, publish/moderation status, users/roles, enquiries, media, brand/contact details, navigation, banners/timing/heights, homepage sections/text, recommendation categories/count, localities, services, FAQs, footer, CMS pages, SEO and listing options. Changes require no UI rebuild.

The public app supports nationwide buy/rent/project search, recent searches, filters, favourites, owner listings/photos, GPS nearby search, facilities, location advantages, enquiries, account dashboards and EMI estimates. GPS coordinates remain in browser memory and are excluded from property-search URLs and recent searches. City/state searches support India-wide listings while keeping Jaipur shortcuts/localities.

Homepage text searches, current-location actions, recent searches and locality shortcuts update an inline results section on the homepage. Results reuse the listing view's filters, sorting, radius controls and favourites; returning to recommendations clears the inline search. Search state and dispatch live in the public app's own hook/context.

Current-location searches resolve the freshly permitted device coordinates directly in the browser through [BigDataCloud's client-side reverse geocoder](https://www.bigdatacloud.com/docs/free-api/free-reverse-geocode-to-city-api), following its [fair-use policy](https://www.bigdatacloud.com/docs/article/fair-use-policy-for-free-client-side-reverse-geocoding-api). The selector displays the most detailed available locality and nearby localities that have pinned, published listings within the selected radius. Names depend on provider coverage and device accuracy. A failed name lookup keeps GPS distance filtering available; it never silently substitutes an IP-derived city. Geocoding requests are not made for stored/property coordinates or by the backend. Tests use mocked responses and make no live geocoder calls.

Next renders crawlable public HTML and metadata, canonical/social tags and JSON-LD. The admin app blocks indexing. HTTP-only sessions and role checks remain in the API. Uploaded media is authenticated and referenced assets cannot be deleted. No email/SMS or property transaction payments are sent.

The website offers Owner, Dealer / Builder and Buyer sign-in. Each public email has one account type. Existing website accounts choose their type at their first successful login after the update. Admin sign-in uses the separate Admin app and its own session. The configured administrator signs in with their username, while promoted administrators use their email. Existing sessions require a new sign-in after this change.

## Advanced property tools

`/matches` ranks buy or rent listings against a user's budget, city, minimum bedrooms, area and amenities. The score explains each preference and its weighting; it is a rules-based fit score, not a valuation or property verification. Guests can try matching, and signed-in users can save their property brief privately.

On active non-sample listings, buyers can send a non-binding purchase-price or monthly-rent proposal. Owners and buyers respond in `/account#offers` with counter-offers, agreement in principle, decline or withdrawal. Each proposal expires after seven days, and revision checks prevent responses to stale amounts. Agreement does not reserve a property, change availability, create a contract or collect payment. The owner still controls listing availability.

Signed-in users can save a private property checklist and notes on each detail page. Notes and preferences are excluded from public user payloads, and revision checks protect notes against overwrites from another tab. Owners receive listing completeness checks and actionable suggestions in their dashboard. Completeness is separate from verification.

APIs live in `backend/routes/propertyTools.js`. The tests use isolated storage and cover account privacy, stale writes, offer ownership and transitions, expiry, persistence, matching explanations and cost arithmetic.

## Property search assistant and loan calculator

`/assistant` accepts typed Hindi, English and Hinglish requests and browser speech input (`hi-IN` or `en-IN`). The homepage, main search microphone and navigation link to this page. The assistant first shows editable extracted filters, then searches actual published inventory. School/hospital and other nearby-place requirements use `locationAdvantages` category and distance data; all requested categories must have numeric distances within the selected radius (default 3 km). Missing proximity data does not count as a match. These filters are retained in saved and recent searches.

The backend `POST /api/search/interpret` works without credentials in a clearly labelled language-demo mode. It recognises common property phrases, city aliases, BHK counts, lakh/crore/thousand budgets and furnishing. For model-backed interpretation, configure `OPENAI_API_KEY` and optionally `PROPERTY_ASSISTANT_MODEL` in the backend environment, then restart the API. Keys stay on the backend; only search text and a bounded list of public locality/city names go to OpenAI. The Responses API uses strict structured output, validated filter values, a timeout, rate limits and `store: false`; service errors fall back to the demo parser. Live model access is not required by tests. Browser speech support depends on the browser and may send audio to its speech service; no audio is uploaded by the app backend.

Property detail pages include a compact `PropertyLoanCalculator` with loan amount, annual interest and tenure controls, monthly EMI, principal/interest breakdown and total repayment. Starting values are illustrative and editable. Admin can hide or show the calculator per property or globally. Calculations handle zero interest and invalid inputs.

## Live property research and PDF brochures

Property detail pages show DealBhaiya asking-price observations, Top Gainers, builders, dealers, demand and recommended locality insights. The client reads the uncached `/api/properties/:id/market` endpoint every 30 seconds and when the page regains focus. API failures preserve the last result with a stale-data notice. Sample listings, unpublished or unavailable properties and blocked-owner inventory are excluded from market statistics.

Daily median sale asking-rates are recorded by locality, city and property type during persistence and the first market read of a new day. History is retained for 400 days with a 100,000-observation cap. YoY gainers require observations about a year apart (14-day tolerance) and at least three listings in both observations. There are no backfilled or invented price trends. Listing mix can change; these are asking-price observations, not transaction valuations. Builders are grouped by the supplied developer name; counts represent active listings rather than a developer's lifetime project count. Dealer identities come from published advertiser names.

Demand uses explicit searches recorded through `POST /api/market/searches`. It aggregates matched locality/property-type buckets over 30 days and deduplicates identical requests from a network address for 15 minutes using salted in-memory hashes. No raw search text, GPS coordinates or IP addresses are retained in the database. A broad search can match multiple localities, so demand percentages describe matched locality searches rather than unique buyers. When there is no real activity or history, sections explain the missing data.

Owner and admin listing forms accept advertiser-provided PDF brochures up to 10 MB. Upload endpoints require the corresponding authenticated session, check PDF header/end markers and use generated filenames. Listing validation accepts only existing uploaded PDF paths. Published property brochure preview and attachment download use `/api/properties/:id/brochure`, with `?download=1` for an attachment. Download availability follows publication and listing availability. PDFs are supplied by advertisers, not generated or independently verified by the platform. A listing with no uploaded PDF clearly says the brochure has not been provided.

## Price Trend & Comparison

Property research includes locality and society comparison for the same city, property type and buy/rent purpose. Advertisers can supply the actual Society / Project name in both listing forms; a developer name or listing title is not inferred to be a society. Daily group medians are observed from eligible live listings and retained for up to six years, subject to a 200,000-observation cap. Existing locality price observations remain available. The chart averages recorded daily medians within each quarter, supports 1/3/5-year windows and up to three additional comparisons, and leaves missing quarters unconnected. Exact quarterly values and observation counts are available below the chart. Percentage changes require at least three listings at both dates and an observation within 14 days of the anniversary. Missing history is explicitly marked rather than forecast. Society and monthly-rental series are kept separate from locality sale rates.

## Storage

Set `MONGODB_URI` to the Atlas connection string and `MONGODB_DB` to the database name, which defaults to `dealbhaiya`. On the first startup, the backend imports the existing `store.json` if the marketplace document is missing. Subsequent starts read users, properties, enquiries, CMS and audit data from MongoDB. The original JSON file stays available as a migration backup. Use explicit local-preview mode for offline development; normal start/dev commands require `MONGODB_URI`. Isolated tests use temporary local storage.

MongoDB stores the marketplace as one atomic snapshot in `marketplace_state`, with a revision check to protect against stale writes. Run one API process. This format is limited by MongoDB's maximum document size. Uploaded files and the locally generated session secret still use `DATA_DIR`. New setups default to `backend/data`, and existing installations with `backend/config/data/store.json` keep that directory.

## Optional account promotion

The configured username/password can sign in directly to the admin app. To promote an additional existing website account, stop the API and run from backend:

    npm.cmd run make-admin -- --email your-account@example.com

Restart the API. Existing accounts keep their passwords. The helper uses the same data resolver and refuses to modify live data.

## Verification

    cd backend
    npm.cmd test
    cd ../frontend
    npm.cmd test
    npm.cmd run build
    npm.cmd run test:next
    npm.cmd run format:check
    cd ../admin
    npm.cmd run build
    npm.cmd test
    npm.cmd run format:check

Tests use isolated temporary storage and ports. Admin tests start only backend + admin, verifying independence from the public frontend. Public tests cover server HTML/SEO, filters, sessions, uploads, 404s and startup. Backend tests cover permissions, CMS persistence, publication, sessions, property validation and account ownership. Live user data is not changed by these tests.
