# GraceLink OTA and metasearch: delivery report

## 1. Stack and why

| Part | Choice | Reason |
|---|---|---|
| Public site | **Astro** (static output) on **Cloudflare Pages** | Pages are pre-rendered HTML, so route and destination pages are crawlable and fast (good LCP/CLS). Only small scripts ship for search, results and the currency switch. |
| Admin panel | **Preact** SPA at `/admin` (same Pages project) | Rich, interactive wizard at about 10 KB of framework; it never touches the public pages' performance. |
| Backend | **Hono** on a **Cloudflare Worker** | Runs next to Pages on the same network; a service binding exposes it at `/api` on the site's own origin, so admin cookies can be `SameSite=Strict` with no CORS. Parallel `fetch` to partners with per-call timeouts fits the Workers model well. |
| Database | **Cloudflare D1** (SQLite) | Managed, no servers. It holds connectors and versions, encrypted secrets, clicks, conversions, logs, CMS and settings, and for direct selling: bookings, payments, invoices, the ledger and counters. The schema is plain SQL (`apps/api/migrations`), so it can move to Postgres later if volume demands. |
| Booking suppliers | **Duffel** (flights), **LiteAPI** (flights and hotels) and **Viator** (tours, needs their approval), built in | Both self-serve, with a test mode from day one, so search → pay → ticket → invoice works end to end before any contract. Amadeus and Sabre plug into the same supplier interface once contracts exist. |
| Payments | **Stripe Checkout** (UK company) | Card details stay on Stripe's page. Cards are authorised first and charged only once the ticket is issued, so a failed booking costs the customer nothing. |
| Email | **Cloudflare Email Service** | Booking confirmations straight from the Worker through a binding: no extra account or API key. |
| Cache | Workers **Cache API** | Caches merged searches and per-connector results (keyed by connector version, so edits take effect at once). |
| Rate limiting | Workers **Rate Limiting binding** + D1 counters | Edge limiter for public endpoints; D1 fixed-window counters for the admin-set limit, outbound per-connector limits and login attempts. |
| Scheduling | Cron trigger every 15 min | Connector health, booking clean-up (missed webhooks, unpaid checkouts, unfinished orders), passport-data erasure and log retention. |
| Local dev | Same Hono app on Node 22 with `node:sqlite` | Fast loop and tests without Cloudflare; `wrangler dev` also works. |

Everything runs on one Cloudflare account; there is no separate server to operate.

## 2. Normalized schema

Every connector, built-in or admin-created, returns offers in this shape (`packages/core/src/schema.ts`). The visual mapper maps partner fields onto these names.

| Group | Fields |
|---|---|
| Common (all categories) | `price` (required, total), `currency`, `deeplink` (partner link or path; the affiliate URL is only built at click time), `provider_offer_id`, `title`, `subtitle`, `image`, `rating` (0–10), `reviews` |
| Set by the engine | `id`, `category`, `provider_id`, `provider_name`, `display_price` / `display_currency` (converted to the traveller's currency), `alternatives` (other partners selling the same item) |
| Flights | `airline`, `airline_name`, `flight_number`, `origin`, `destination`, `depart_at`, `arrive_at`, `duration` (min), `stops`, `stop_airports` (codes), `operated_by` (only when another airline flies than the one on the ticket), `return_depart_at`, `return_arrive_at`, `return_duration`, `return_stops`, `return_stop_airports`, `return_operated_by`, `return_flight_number`, `return_airline` and `return_airline_name` (only when another airline flies back), `cabin` |
| Hotels | `hotel_name`, `stars` (0–5), `address`, `city`, `lat`, `lng`, `check_in`, `check_out`, `price_per_night` |
| Own bookings | `own_booking` (`own_fare` for fares the GraceLink team enters, `rule` for partner flights the team can also ticket, plus an optional note), `baggage` |
| Direct selling | `direct` (what the customer sees for a fare GraceLink sells itself: selling price, fare conditions, baggage, whether passports are needed). The supplier's own price and offer ID are kept server-side only and are never sent to the browser. |
| Cars, tours, insurance, eSIM, transfers, other | `location`, `duration_text`, `duration_max`, `price_basis` (`from` or `from_person` when the partner only gives a starting price), plus `address`/`city`/`lat`/`lng`/`duration` where relevant |

A search request is normalized too (`SearchQuery`: category, trip type, origin, destination, dates, legs for multi-city, travellers, rooms, cabin, location, currency, locale, country). A response carries the offers, the per-partner status (ok, error, timeout, skipped, rate-limited, cached, with timings, and "searching" while results are still coming in) and, for multi-city, offers grouped by leg. For flights it also carries the colours of the airlines and the cities of the airports in it, for the boarding passes.

Shared adapter interface (`packages/core/src/adapter.ts`), used by the generic connector, Duffel, LiteAPI, Viator and GraceLink's own fares alike: `search(query)` (it can hand on what it has found so far while the partner is still sending), `normalize(raw)`, `buildDeepLink(offer, click)`, `healthCheck()`, plus `allowedRedirectHosts()`. Booking suppliers add a second interface (`packages/core/src/booking/supplier.ts`): `getOffer`, `createOrder`, `getOrder`, `quoteCancel`, `confirmCancel`.

Booking records (`apps/api/migrations/0005_direct_sell.sql`): bookings (status, prices in pence, encrypted passengers, supplier order), payments (Stripe checkout and payment), invoices and credit notes (gap-free numbers), journal entries and lines (double-entry, one entry per business event), accounts (chart of accounts), booking events (history), and Stripe webhook events (handled once).

Duplicates are merged on airline + flight number + departure minute + route (+ return) for flights, plus number of stops and arrival minute for flights with a connection (two trips can begin on the same plane and go on differently), and on name + location + dates for hotels; the cheapest wins and the others are kept as alternatives. Sorting: cheapest, fastest, and best (a weighted mix of price, duration and stops for flights, or price and rating for hotels).

## 3. Direct selling: what was built and what was assumed

**Built:** GraceLink sells flights and hotels itself. Customers book on gracelinktravel.com, pay by card through Stripe, and GraceLink books through Duffel (flights) or LiteAPI (flights and hotels). Then the invoice is issued, the sale is posted to the books and a confirmation email goes out. The admin panel gained a sales overview, bookings with staff actions (retry, resolve, airline cancellation, refund, resend email, notes), invoices and credit notes, accounting (profit and loss, VAT, trial balance, journal, chart of accounts, CSV exports), selling setup (online booking switch, pricing rules with a live preview, company and VAT details, invoice settings), payments and booking suppliers. The admin also got a new look: grouped menu with icons, and a slide-in menu on phones.

**Tested:** the whole flow, from search to Stripe payment to ticket, invoice and refund with a credit note, runs against fake Duffel, LiteAPI and Stripe services built from their published documentation (`DEV_BOOKING_MOCK`), in automated tests and in the browser. **No real Duffel, LiteAPI or Stripe account was used**, because none was available here. Do this first with a Duffel test token or LiteAPI sandbox key and Stripe test keys.

**Tours (Viator, December 2026):** customers can book tours on GraceLink's own site with Viator's "Full Access + Booking Affiliate". It follows Viator's published API description, payment guide and certification rules. It is ready but switched off until Viator approves the account (README, "Viator as a booking supplier"). **Tested only against a fake Viator and a fake card form**, in automated tests and in the browser in English and Arabic. The first real check is a sandbox booking.

**Assumptions** (questions not answered; each can be changed):

| Topic | Assumption | How to change |
|---|---|---|
| Company | Grace Link Travel & Tourism Company Ltd., UK, base currency GBP, as you said the platform operates from the UK | Admin → Selling & pricing → Company |
| Payments | Stripe, through the UK company | Another gateway needs code: payments sit behind one module (`apps/api/src/stripe.ts`) |
| VAT | Off by default; "margin includes VAT" available for the UK Tour Operators' Margin Scheme. Your accountant decides which applies | Admin → Selling & pricing → Company / VAT |
| Suppliers | Duffel and LiteAPI (test modes work immediately) | Admin → Booking suppliers |
| Amadeus | Amadeus closed its Self-Service APIs in July 2026 (reported by PhocusWire and Ignav); booking now needs an Amadeus Enterprise agreement | Adapter written once the agreement and documentation arrive |
| Sabre | Needs a Sabre agency agreement and Pseudo City Code | Same |

No Amadeus or Sabre endpoints were invented. Their entries on the Booking suppliers page list what each needs.

**Cloudflare clean-up done:** deleted the test site (Pages project `gracelink-web`), the test backend (Worker `gracelink-api-staging`), its database (D1 `gracelink-staging`) and the `ota.gracelinktravel.com` link to it. Kept: the `gracelink-website` Worker that serves gracelinkgroup.com, and all DNS. The repository's test-server settings were removed too.

**Not done yet, needs your go-ahead:** creating the production Worker, database and site on Cloudflare and pointing gracelinktravel.com at them. gracelinktravel.com currently shows a site hosted at Hostinger, which this would replace. The README section "Deployment" has the exact steps.

## 4. Travelpayouts: widgets in the partners section

Travelpayouts was the first search partner. Since December 2026 it is used in one place only, at the owner's request: its widgets and banners pass by in **Our official partners** on the home page (README, "Our official partners"). The adapter for its Data API, the live-results box and the price calendars were removed.

| Feature | Status | In this build |
|---|---|---|
| **Widgets and banners** | Available to every partner; the code carries your Partner ID | **Working**: paste the code in Admin → Content → Official partners. Each runs in a protected frame. |
| **White Label, widget type** | Set up in your Travelpayouts account | Its code can be pasted the same way. Not yet seen with a real White Label. |
| **Place names** (`autocomplete.travelpayouts.com/places2`) | Public, no account | Still used for the airport and city suggestions in English and Arabic, by the server only; falls back to a small built-in list. |
| **Live flight search API** | Needs their approval: at least 50,000 monthly users | Not used. Live prices come from LiteAPI and Duffel. |

What was tested: a real price-calendar widget in the protected frame looks the same and loads the same data as on a plain page (it was used without a Partner ID). Widgets with your own Partner ID have to be checked with the **Preview** button.

## 5. Placeholders and configuration points

| Item | Where | Action |
|---|---|---|
| D1 `database_id` | `apps/api/wrangler.jsonc` | Paste the ID from `wrangler d1 create` |
| Site domain `gracelinktravel.com` | `PUBLIC_SITE_URL`, `SITE_URL` | Already set; add the domain to the Pages project when you switch from Hostinger |
| Duffel access token | Admin → Booking suppliers → Duffel | Test token first (`duffel_test_…`), live token and Duffel balance for real tickets |
| LiteAPI key (booking) | Admin → Booking suppliers → LiteAPI | Sandbox key first (`sand_…`), then `prod_…` with a payment card saved at LiteAPI or a credit line |
| LiteAPI Payment SDK key and commission | Booking suppliers → LiteAPI → "The customer pays LiteAPI" | Optional way to be paid without your own Stripe account. Key from LiteAPI's API keys page; flight commission needs to be switched on by LiteAPI |
| LiteAPI flight payment mode (`usePaymentSdk`) | Booking suppliers → LiteAPI flights | **To confirm with LiteAPI:** which value a live account paying by its saved card needs. Automatic sends `true` for a saved card on a live key, `false` for a credit line or the sandbox |
| LiteAPI live flights | LiteAPI account | **To confirm with LiteAPI:** flights must be activated on your account; make one low-cost live booking first |
| Viator booking access | Viator (affiliateapi@tripadvisor.com) | Needs their approval, certification forms and a yearly PCI SAQ A. Then the sandbox key, later the live key: Admin → Booking suppliers → Viator |
| Viator card form hosts | `apps/web/public/_headers`, `deploy/server/Caddyfile` | Taken from Viator's payment guide, for the sandbox and live. If the form stays empty, compare them with the browser's error messages |
| Viator `voucherDisplayedPostPayment` | not sent | Viator's web pages mention it, the API description we were given does not. **To confirm with Viator** during certification |
| Stripe secret key and webhook secret | Admin → Payments (super admin) | Add the webhook endpoint and its events (listed on the Payments page) in Stripe |
| Company address, company number, VAT number | Admin → Selling & pricing → Company | Printed on invoices; empty until you fill them in |
| VAT treatment and rate | Admin → Selling & pricing → Company | Confirm with your accountant |
| Markup and fees | Admin → Selling & pricing → Pricing | Default markup is 0 until you set it |
| Terms and conditions page | `/terms/` (site) and Admin → Selling & pricing → Invoices | The page is a starting draft; have it reviewed by a solicitor |
| Booking email sender | `EMAIL_FROM`, Cloudflare Email Service | Onboard gracelinktravel.com (`wrangler email sending enable`) |
| Exchange rates GBP, EUR, AED (SAR/USD 3.75 is the real peg) | Admin → Settings | Set fallback rates and optionally enable automatic display rates. Customers are always charged in the fare's own currency; these rates only convert displayed prices |
| Partner widgets and banners | Admin → Content → Official partners | Paste the codes from your Travelpayouts account; the section is hidden until then |
| Airline logos from `pics.avs.io` | results and checkout pages | Commonly used Aviasales logo CDN; not formally documented |
| Airline colours on the boarding passes | `packages/core/src/airlines.ts` | Set by eye for the well-known airlines, taken from the logo for the others; not official brand values. Logos and names belong to the airlines: if one objects, `x` in its line shows its name only |
| `example-hotels.com` connector | `examples/connectors/` | Illustrative only; not a real partner |
| WhatsApp number for GraceLink fares | Admin → GraceLink fares | Defaults to the contact WhatsApp number; set the number your booking team uses |
| LiteAPI API key, white-label domain, margin | Admin → Partner APIs → LiteAPI | Enter key and domain; margin is set in LiteAPI's dashboard |
| Viator API key | Admin → Partner APIs → Viator | From an affiliate account. Request, login and fields follow their v2 documentation; not yet run with a real key |
| GetYourGuide access token | Admin → Partner APIs → GetYourGuide | Ask GetYourGuide for API access: their pages do not say clearly who gets it. Not yet run with a real token |
| GetYourGuide picture format ID | GetYourGuide connector → Test & map | Unknown; photos are off until they confirm it |
| Sub-ID on GetYourGuide links | GetYourGuide connector → Deep link | Unconfirmed; links are passed on unchanged |
| Skyscanner, Booking.com, Agoda, Kiwi.com | Admin → Partner APIs (information only) | Access needs each partner's approval. Skyscanner and Booking.com then need a built-in adapter |
| LiteAPI postback | connector postback (off) | LiteAPI's docs show no webhook; parameter names are placeholders |
| WhatsApp number for visa requests | Admin → Visa & services | Defaults to the contact WhatsApp number |
| Visa fees | Admin → Visa & services → Services | None built in; add a price note per service if you want |
| Global visas: which ones, fees, times, documents | Admin → Visa & services → Global visas | None built in, on purpose: rules differ by passport and change. Until you add some, travellers apply with the purpose of the trip and the team replies |
| General services | Admin → Visa & services → General services | Starts with "Services for KSA residents"; add your own |
| Tamreer App ID and App Key | Admin → Visa & services → Muqeem check | From vv.muqeem.sa → Direct Integration (API); start in the Test environment |
| Tamreer daily limit and public checks | Admin → Visa & services → Muqeem check | Default 200 checks a day, public checks off; confirm your Tamreer terms allow public checks |
| Tamreer test sign-in host | Admin → Visa & services → Muqeem check (test only) | Default: production host (see limitations) |
| Muqeem main API (issue/extend visas) | not connected | Sold by Elm/Rabet to sponsoring establishments; not needed for checks |
| Contact emails and office addresses | Admin → Content → Contacts | Empty; phone numbers are filled in |
| Destination images and copy | Admin → Content | Short default texts; add your own images |
| Commission reporting | Dashboard | Summed as reported by partners; mixed currencies are not converted |

## 6. Known limitations and notes

- **Screen sizes:** every public page and the admin panel were checked at 24 sizes, from 320-pixel phones to 4K and ultra-wide monitors, upright and sideways, in English and Arabic. This was done in a desktop browser set to those sizes, with the graphics worked out by the processor; it has not been seen on real phones or timed on a real graphics chip. On small phones (below about 390 × 844, and sideways) the home page's footer goes on a little below the edge of the screen.
- **Take-off:** the flight into space after Search was checked from start to results in a desktop browser (flights, multi-city, hotels, English and Arabic, slow partners, refused searches, changing one's mind on the way), again with the graphics worked out by the processor. How smooth it is on a real phone has not been seen. Devices that are too slow for it, measured while the home page is open, go straight to the results.
- Multi-city searches each leg separately and shows legs as tabs; partners that support true multi-city can be connected as generic connectors.
- GraceLink fares (booked over WhatsApp) are shown as entered by the team, with no availability check, and a request is logged when the traveller presses the button, whether or not they then send the WhatsApp message. Own fares are kept separate from partner offers when results are merged, so the traveller always sees both.
- **LiteAPI hotels** (example connector): unverified until a sandbox test: whether `iataCode` accepts city codes (`LON`) or only airports, and whether `guestNationality` is required (the docs disagree; the connector sends it). The hotel form sends child ages in the selected rooms. Bookings and margin do not arrive by postback (no webhook documented); they can be matched by the `CLICK_ID` custom tag in LiteAPI's booking list.
- **KSA visa services**: requests (issue, extend, final exit) go to the team on WhatsApp. Visa **checks** use Tamreer, the API of Muqeem's Visa Validity Portal, built from "Tamreer REST Services – Integration Guide" v1.2 (sign-in with App ID/App Key, then `er/check` for residents' exit/re-entry visas and `visit/check` for visit visas; hosts `https://vv.muqeem.sa/api` and `/api/test`). Tested against a mock built from the guide's test data, not against Tamreer itself (no keys in this environment). Unconfirmed:
  - **Test sign-in:** a probe without keys showed only the production sign-in answering publicly, so test checks sign in there; this can be switched in the admin.
  - **Not-found answer:** the guide doesn't show it; `success: false` is treated as "not found".
  - **Token fields:** the guide spells them two ways (`expireIn`/`expiresIn`, `Id_token`/`id_token`); both are accepted.
  - **Cost and terms:** each check is billed (published fees from SAR 3.00 to SAR 0.50 per check plus VAT, "subject to final approval"), and Tamreer names airlines and ground handlers as its users. Public checks are therefore off by default, limited per visitor, per number (6 a day) and per day. A visitor who gives two matching details sees every detail of the visa and can download or print a GraceLink report; an admin switch limits this to the decision, status, type and dates. The check log stores only the last 4 digits, and reports are not stored.
  - **Speed:** the time a check takes at Tamreer itself is not known here and cannot be changed by this platform. What was removed is everything around it: signing in and connecting now happen while the form is filled in, and the PDF is ready before it is asked for. The guide names neither a limit nor a price for signing in.
  - **Bot protection:** public checks use rate limits and a honeypot field; adding Cloudflare Turnstile would harden them further.
  - **Muqeem main API:** sold by Elm/Rabet for the sponsor's own passport operations; not used here.
- The public site is pre-rendered: CMS changes go live after **Rebuild site** (Pages deploy hook, Git integration). Prices refresh in the browser.
- **Direct selling:**
  - **UK rules:** selling flights to UK customers can fall under ATOL (Civil Aviation Authority) rules, especially when flights are sold together with hotels. This build does not issue ATOL certificates; check with the CAA or your adviser before selling live.
  - **Flight ages** are entered at search and checked against dates of birth at checkout. Ages 12–17 still use the adult category. Confirm supplier eligibility for those travellers before launch.
  - **LiteAPI live results:** built from LiteAPI's published documentation and tested only against a fake LiteAPI. How much sooner the first flights and hotels appear depends on how LiteAPI sends them; the log shows it for each search. Each time the server has been started, the first flight search and the first hotel search are sent both ways, to check that live results work.
  - **LiteAPI families** can select flight ages and hotel rooms. Verify real sandbox responses against the [Phase 2 checklist](PHASE2.md).
  - **LiteAPI Payment SDK:** built from LiteAPI's published documentation and tested only against a fake LiteAPI and a fake card form. Make a sandbox booking, then one low-cost live booking. Unused card holds are released by LiteAPI/Stripe, not by GraceLink. When LiteAPI does not state the commission, it has to be entered in the books by hand from its payout report.
  - **LiteAPI e-tickets:** ticket numbers are not listed by the API; the airline reference is shown instead.
  - **LiteAPI refunds:** the quote is an estimate until the cancellation is done. A cancellation still waiting for the airline shows its result after **Refresh**.
  - **Language:** fare rules, hotel rules and baggage text come from the supplier in English only.
  - **Airline cancellation and refunds are separate steps:** cancelling with the airline or hotel shows the supplier's refund quote; refunding the customer is a second step where staff choose the amount, and it issues a credit note.
  - **Currencies:** customers are charged in the fare's own currency, and only currencies with 2 decimals can be charged.
  - **Emails** use Cloudflare Email Service or the optional self-hosted SMTP binding (see deploy/server/README.md).
  - **Tours (Viator):** texts are in English only; pickup places without a name are not offered, so a few tours cannot be booked here; Apple Pay and Google Pay are not built. Viator pays refunds and the commission; the payout is recorded in the books by hand.
  - **Cars:** not sold directly yet; they still use partners or WhatsApp requests.
- **Visitor log and CRM:** IP addresses, approximate places and customer records are personal data under UK GDPR. The log is kept 30 days by default, the terms page describes it, and contacts can be erased; the wording and retention need your adviser's approval. Places are approximate.
- The site's Content Security Policy still allows inline scripts (`'unsafe-inline'`), because the theme script runs before the page is drawn. Every value inserted into pages is escaped; moving to hashed scripts would harden it further.

## 7. Security review of the direct-selling work

A security review of everything added for direct selling (checkout, Stripe payments and webhook, Duffel booking, bookings, invoices, accounting, admin sales pages) found two issues, both fixed and covered by tests:

| Finding | Severity | Fix |
|---|---|---|
| The "Terms and conditions" link at checkout was saved by managers and could be set to a `javascript:` address, which would run in a customer's browser on the checkout page | Medium | The link must be a page on the site or an `https://` address, checked on save and again in the browser |
| A cancellation quote ID was confirmed without checking that it belonged to the booking's own airline order | Low | The quote is read from Duffel first and refused if it is for another order |

Checked and found sound: every new admin route requires a signed-in session, the CSRF token, an Origin check and the right role; Stripe webhook signatures (with a 5-minute window) and once-only handling; idempotency keys on Stripe calls that create a payment page, charge, release or refund; server-side prices (the browser never sets one); compare-and-set status changes; encryption of passenger data; invoice HTML escaping; CSV formula protection; and the fixed Duffel API host, so a stored token can never be sent elsewhere. (LiteAPI was added after this review; its hosts are fixed in the same way.)

## 8. Recommended next referral partners

These are suggestions to evaluate. Access rules, commission rates and API availability were **not** verified; check each program's current terms before integrating.

1. **Hotels** (the biggest gap since Hotellook closed): **LiteAPI** is ready to connect in **Partner APIs** (key and white-label site needed). Also Booking.com Affiliate Partner Programme, Agoda Partners (strong in the Gulf), and the Expedia Group affiliate program (Hotels.com / Expedia).
2. **More brands inside Travelpayouts**: the same account gives access to other travel programs (car rental, eSIM, tours and activities, transfers, insurance). Add their widgets or banners to the partners section. Check the Travelpayouts program catalogue for current brands and terms.
3. **More flights**: the Kiwi.com and Skyscanner partner programs, and Wego's affiliate program (MENA-focused). Their APIs usually require approval or minimum traffic.
4. **Tours and transfers**: **Viator** (affiliate links: key without approval; booking on your own site: with their approval) and **GetYourGuide** are ready to connect in **Partner APIs**; also the Klook affiliate program, and Kiwitaxi or similar airport-transfer partners.
5. **eSIM**: Airalo's affiliate program; it suits the eSIM category already in the schema.

For direct selling, the next suppliers to talk to are an Amadeus Enterprise or Sabre agreement (through a consolidator if GraceLink is not IATA-accredited), and a hotel supplier with a booking API so hotels can be sold directly too.

Each referral partner above can be added through **Admin → All connectors → + New connector**, without code, as long as the partner offers an HTTPS JSON or XML API; partners that only offer banners or widgets go in the partners section.
