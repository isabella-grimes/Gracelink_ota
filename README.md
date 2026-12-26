# GraceLink Travel & Tourism: online travel agency and metasearch

GraceLink Travel is two things on one site, run by Grace Link Travel & Tourism Company Ltd. (UK):
- **An online travel agency.** Customers book and pay for flights, hotels and tours on gracelinktravel.com. GraceLink orders them from a booking supplier (Duffel for flights, LiteAPI for flights and hotels and Viator for tours are built in; Amadeus and Sabre slot in once their contracts exist), takes the payment by card through Stripe, issues the invoice, and keeps the books.
- **A metasearch site.** Results from affiliate partners are shown next to GraceLink's own fares; the traveller is redirected to the partner to book, and GraceLink earns commission. Partners are connected from the admin panel without code changes or redeploys. Travelpayouts widgets have their own place, the **Our official partners** section on the home page.

The admin panel has sales reports, bookings with staff actions, invoices and credit notes, double-entry accounting with VAT and profit-and-loss reports, pricing rules, and everything for partners and site content.

```
apps/web       Public site (Astro, static) + admin panel (Preact SPA at /admin) → Cloudflare Pages
apps/api       Backend (Hono on a Cloudflare Worker) + D1 database          → Cloudflare Workers
packages/core  Shared engine: normalized schema, templates, JSONPath/XPath mapping,
               SSRF-safe HTTP, auth (API key/Bearer/Basic/OAuth2/HMAC), generic connector,
               Duffel, LiteAPI and Viator adapters, merge/de-dupe/sort,
               booking domain (pricing, money, invoices, double-entry accounting, Stripe)
examples/      Connector export files used in the guide below
```

See [REPORT.md](REPORT.md) for the stack decision, the normalized schema, how Travelpayouts is used, placeholders and recommended next partners.

## How it fits together

```
Browser ──► Cloudflare Pages (static pages + /admin)
              └─ /api/*  Pages Function ──(service binding, same origin)──► Worker "gracelink-api"
                                                                              ├─ D1 (connectors, encrypted secrets, clicks, conversions, logs, CMS,
                                                                              │      bookings, payments, invoices, ledger)
                                                                              ├─ Cache API (search + provider caches)
                                                                              ├─ partner APIs (parallel, rate-limited, time-boxed)
                                                                              ├─ Duffel, LiteAPI, Viator (prices, orders, cancellations)
                                                                              ├─ Stripe (checkout, capture, refunds) ◄── webhook
                                                                              └─ Cloudflare Email Service (booking confirmations)
```

- `POST /api/search` calls every enabled connector for the category in parallel, skips the ones that are slow, failing or rate-limited, converts currencies, merges duplicates (keeping the cheapest and listing the others as alternatives), caches the merged result and stores it for 6 hours so redirects can be rebuilt on the server. The results page asks with `Accept: text/event-stream` and gets the results as they come in.
- `POST /api/search/start` is sent the moment a visitor presses Search, while the results page is still loading. On the home page the take-off asks `POST /api/search?part=first` instead, and the results page gets the rest of the same search with `?part=rest`. See [How fast a search is](#how-fast-a-search-is).
- `GET /api/go/:searchId/:offerId` builds the partner deep link on the server with a fresh sub-ID, checks the host against the connector's allow-list, logs the click and answers with a 302. Failed redirects are logged and sent to `/redirect-error/`.
- `GET|POST /api/postback/:connectorId/:token` receives conversion and commission postbacks and matches them to clicks by sub-ID.
- `GET /api/checkout/quote` re-prices a GraceLink fare with the supplier; `POST /api/checkout/book` stores the passengers (encrypted) and opens a Stripe Checkout page; `POST /api/payments/stripe/webhook` moves the booking on once the card is authorised. See [Direct selling](#direct-selling-own-ota).
- `POST /api/booking/lookup`, `POST /api/booking/pdf` and `POST /api/booking/invoice` let customers see their booking and download its confirmation and invoice as PDF, with their reference and email.
- A cron trigger every 15 minutes updates connector health, finishes bookings whose webhook never came, expires unpaid checkouts, erases passport details after the retention period and prunes old logs.

### How fast a search is

Almost all of the waiting is for the partner: a full LiteAPI flight search took 4 to 14 seconds in December 2026, GraceLink's own server adds about 0.2 seconds. So the site does this:

- **It starts at once.** Pressing Search starts the search on the server while the results page is still loading, and the page then joins it. This works on your own server; on Cloudflare one request cannot wait for the work of another, so there the results page starts the search.
- **The take-off uses the wait.** On the home page the camera climbs into space while every partner is searching, for about 6 seconds, less when all have answered. The results page then opens with what has come already. On your own server it joins the same search for the rest, which counts as one search in the statistics and the limits; on Cloudflare it asks again, and gets the kept results if the search has finished by then.
- **It shows results as they come in.** Partners are asked at the same time, and each one's results appear as soon as they are there. LiteAPI sends its flights and hotels in parts, and each part is shown when it arrives. A line above the list says that more results are coming. New results wait while the visitor is scrolling, pointing or filtering, and what they are looking at stays in its place.
- **Equal searches are shared.** Visitors who search for the same thing at the same time share one search (own server), and finished results are kept for 10 minutes (**Settings → Search cache**). Results that broke off half-way are shown, but not kept.
- **It loads the scripts of a page in one go** (`apps/web/preload-scripts.mjs`), which saves a phone several trips to the server.
- **It draws only what is looked at.** The first 12 results are drawn at once, the others while the visitor scrolls, long before they can be seen. That keeps sorting and filtering quick on phones.

**Where to see it:** in the admin panel under **Logs**, the LiteAPI requests say how live results went:

| Note behind `flight_rates` or `hotel_rates` | Meaning |
|---|---|
| `live, first results after 2.1 s` | LiteAPI sent its results in parts; the first ones came after this time |
| `in one piece, to check the live results` | Sent together with a live request, to see whether live results work with your account. This happens once for flights and once for hotels each time the server has been started |
| `in one piece, live results are off for now` | Only the answer in one piece had results. Live results are tried again after 6 hours |
| `in one piece, live results failed` | The live answer broke down, so the same search was sent again the other way |

LiteAPI sends the names and photos of hotels only at the end of a live answer. So that hotels can be shown earlier, their names are asked for separately (`hotel_names`, free of charge) and kept for a week, or until the server is started again.

If searches are still slow, look at the time of the first results in the log and ask LiteAPI support about it. For hotels you can also shorten **LiteAPI search time** on the LiteAPI hotels page: LiteAPI then answers sooner, with the rates it has by then.

### Boarding passes in the flight results

Every flight result is drawn as a boarding pass in the look of its airline: the logo, the airline's two colours, the flights, and a stub with the price and the buttons. When another airline flies the way back, that flight gets a strip of its own. The checkout and the booking page show the trip with the same strip.

- **Colours, logos and names** are in `packages/core/src/airlines.ts`, one line for each of about 790 airlines, for example `EK d71921 c5a253 = Emirates`: code, main colour, second colour, logo, name. The top of the file explains each part. To change an airline or add one, edit its line, run `npm test` (it checks that the text on every strip is easy to read) and deploy. An airline that is not listed gets GraceLink's colours and its name.
- **Logos** come from `pics.avs.io`, Aviasales' logo service. A few airlines are printed by name instead, because the service still has the picture of the airline that used their code before. To show any airline by name, put `x` in its line.
- **City names** below the airport codes are in `packages/core/src/cities.ts`, in English and Arabic.
- **It shows only what is known.** Nothing is booked yet, so there is no passenger, gate or seat on it, and the bars are only drawn: they cannot be scanned. What a partner does not send is left out.
- **"Operated by"** appears below a flight that another airline flies than the one on the ticket. Duffel and LiteAPI send this. The checkout, the booking page and the PDF confirmation say it too.
- **An API you connect yourself** can fill all of it: under **Test & map** there are fields for the airports of the stops, for who operates a flight, and for the airline and flight number of the way back.

## Local development

Requirements: Node 22+ (the dev server uses the built-in `node:sqlite`).

```bash
npm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
# put a key in ENCRYPTION_KEY:  openssl rand -base64 32
# set DEV_ALLOW_PRIVATE_NETWORK=true if you want to try the local mock partner

npm run dev:api        # API on http://localhost:8787 (Node + SQLite file apps/api/dev.sqlite)
npm run dev:web        # site on http://localhost:4321, /api proxied to :8787
npm run mock --workspace apps/api   # optional: fake hotel partner on :8790 (needs X-Api-Key: demo-key)
#   it also mocks Tamreer (Muqeem visa checks): set DEV_TAMREER_BASE=http://localhost:8790 in apps/api/.dev.vars, then use App ID TestApp1 / App Key test-app-key-123
```

To try direct booking without real Duffel, LiteAPI, Viator or Stripe accounts, set `DEV_ALLOW_PRIVATE_NETWORK=true` and `DEV_BOOKING_MOCK=true` in `apps/api/.dev.vars`. The dev API then serves a fake Duffel, LiteAPI, Viator and Stripe under `/__mock`. In the admin panel, save the Duffel token `duffel_test_localmock` (Booking suppliers → Duffel), the LiteAPI key `sand_localmock` (Booking suppliers → LiteAPI), the Viator key `viator-localmock-0001` (Booking suppliers → Viator; its card form comes from Viator's own server and refuses the fake booking, so the last step only works in the automated tests) and the Stripe secret key `sk_test_localmock1234` (set `DEV_MOCK_LITEAPI_KEY=prod_localmock` to act like a live LiteAPI key) with any webhook secret of the form `whsec_` plus 10 characters (Payments). Then switch on online booking under Selling & pricing. The fake Stripe page has a "Pay" button that confirms at once. The mock only runs when `ENVIRONMENT=development`. To see how results come in, set `DEV_LITEAPI_PACE=1500,2500,4000` (the fake LiteAPI sends its results in parts, after this many milliseconds) and `DEV_LITEAPI_MORE=60` (that many more flights and hotels).

Open http://localhost:4321/admin/, enter the `SETUP_TOKEN` from `.dev.vars`, and create the super admin.

To run the real Workers runtime locally instead: `npm run db:migrate:local --workspace apps/api` then `npm run dev:worker --workspace apps/api`.

Checks:

```bash
npm test               # engine, mapping, SSRF, auth, adapters, pricing, invoices, ledger, Stripe, booking flow, two-step login, PDFs, API end to end
npm run typecheck      # core, API, site and the Pages Function
npm run build:web
```

The same checks run on GitHub Actions (`.github/workflows/ci.yml`) for every pull request and every push to `main`. CI also bundles the API Worker with `wrangler deploy --dry-run` (no deployment, no Cloudflare credentials needed).

## Configuration

### Backend Worker (`apps/api/wrangler.jsonc`)

Non-secret variables (`vars`):

| Variable | Example | Purpose |
|---|---|---|
| `ENVIRONMENT` | `production` | `development` relaxes cookie names for localhost only |
| `PUBLIC_SITE_URL` | `https://gracelinktravel.com` | Origin of the public site: used in postback URLs, redirect-error links and the admin Origin check. **Set your real domain.** |
| `ALLOWED_ORIGINS` | *(empty)* | Comma-separated extra origins allowed for CORS. Leave empty when the site calls the API through the Pages proxy (recommended). |
| `EMAIL_FROM` | `bookings@gracelinktravel.com` | Sender of booking confirmation emails. Its domain must be onboarded to Cloudflare Email Service (see Deployment). |

Secrets (set with `wrangler secret put`, never in files):

| Secret | Purpose |
|---|---|
| `ENCRYPTION_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts partner keys and tokens at rest (AES-256-GCM). Keep a backup: secrets saved with it cannot be read without it. |
| `SETUP_TOKEN` | One-time token required to create the first super admin. |
| `IP_HASH_SALT` | Salt for hashing IP addresses in logs (no raw IPs are stored). |

Bindings: D1 database `DB`, Rate Limiting `RL_PUBLIC` (60 requests/minute per IP on public endpoints, on top of the admin-configurable per-minute search limit), Email Service `EMAIL` (`send_email`), cron `*/15 * * * *`.

Partner, Duffel, LiteAPI and Stripe credentials are **not** environment variables. They are entered in the admin panel, encrypted, shown masked, and never sent to the browser.

### Site (`apps/web`)

Build-time variables (Cloudflare Pages → Settings → Variables, or your shell):

| Variable | Example | Purpose |
|---|---|---|
| `SITE_URL` | `https://gracelinktravel.com` | Canonical URLs, sitemap, hreflang |
| `API_BUILD_URL` | `https://gracelink-api.<account>.workers.dev` | Where the build reads CMS content, popular routes and partner widgets for pre-rendered pages. Without it the build uses the default content in `packages/core/src/content-defaults.ts`. |
| `PUBLIC_API_BASE` | *(empty)* | Only if the browser must call the API on another origin. Leave empty to use the same-origin `/api` proxy. |
| `API_DEV_URL` | `http://localhost:8787` | Local dev proxy target |

**Logo.** The GraceLink Travel & Tourism logo (English only, without the Arabic line) lives in `apps/web/public/brand/`. The globe and plane are animated: the earth turns slowly and the plane flies round it with its gold trail streaming out behind it, passing behind the globe and back in front. The page first shows a still picture (`mark-gold.webp` or `mark-blue.webp`), then a small canvas draws the moving one over it (`apps/web/src/lib/logo-mark.ts`, `src/styles/logo-mark.css`). It draws about 30 pictures a second and only while the logo is on screen, which costs a phone far less work than an animated SVG. For visitors whose device asks for reduced motion, the still picture stays. Speeds: the globe turns once in 60 s (`SPIN` in `logo-mark.ts`) and the plane and its trail circle once in 16 s (`ROUND`; `TRAIL_LEN` and `TRAIL_WIDTH` set the trail's length and thickness).

**Texts on the page.** All texts are in `apps/web/src/lib/i18n.ts` and `tour-i18n.ts`. Each page carries only the texts its own scripts use: `src/lib/page-texts.ts` finds them when the site is built, by reading which keys the page's scripts name. So write keys in full in a script (`t('results.sort')`), or at least their beginning (`t('va.e.' + code)`).

| File | Used for |
|---|---|
| `earth-gold.webp`, `earth-white.webp` | The turning world map inside the globe (gold for dark backgrounds, white for the blue version). Natural Earth map data, public domain. |
| `plane-gold.webp`, `plane-blue.webp` | The orbiting plane, pointing right |
| `mark-gold.webp`, `mark-blue.webp` | The still globe, plane and trail, shown until the moving one starts |
| `wordmark-gold.webp` | "TRAVEL & TOURISM / GRACELINK" next to the globe: site header and admin sidebar |
| `wordmark-gold-tag.webp` | The same with "THE NAME YOU CAN TRUST": site footer |
| `wordmark-blue-tag.webp` | Blue and gold text: admin sign-in, with the blue globe |
| `gracelink-logo.png` | Still logo for search engines (structured data) |
| `favicon-32.png`, `favicon-192.png`, `apple-touch-icon.png` | Browser tab and home-screen icons |
| `pay-logos.svg` | Payment logos in the footer (shapes from [Simple Icons](https://simpleicons.org/), CC0; the marks belong to their owners) |

**Home page and take-off.** The home page opens on the search itself: the Flights tab, with the search box in the middle of the screen, the visitor's own sky above it (see below) and the sea and a slim shore at the bottom. There is nothing to scroll through. Above the Search button a title flashes, one after another ("Are you ready to take off?", "Are you ready for your next journey?" …). When a visitor presses Search, the camera takes off: the nose goes up, the sea sinks away, it flies through the clouds and looks back on them from above, the blue thins out, and after 5.6 seconds it is in space above the slowly turning Earth. It flies by itself, without any scrolling (`scripts/takeoff.ts`). The clouds are those of the visitor's own weather; when the sky is clear, some come into view from above as the nose goes up, so that there is always something to fly through (`setPuffs` in `scripts/space-scene.ts`).
- **The wait is used:** every partner is asked the moment Search is pressed. The route, the dates and the number of results so far are shown on the way.
- **The end:** once the camera has arrived and there is something to show, the last picture turns into the results page. That page opens with everything that has come so far and gets the rest there (`handOver` in `scripts/search-query.ts`). When every partner has answered early, the flight goes almost twice as fast. After 9 seconds the results page opens in any case, and if the search fails, at once.
- **Nobody has to wait for it:** "See results now" opens the results at any time. "Change search", Escape and Android's Back fly back down to the filled-in form.
- **No flight, the results open directly:** with reduced motion or Data Saver on, without WebGL2, on devices that are too slow for it, and when Search is pressed before the maps of the Earth are there.
- **Settings:** the way of the camera (`WAY`), of its nose (`NOSE`) and the times (`SPACE_AT`, `LONGEST`, `HURRY`) are at the top of `takeoff.ts`. For testing, `?takeoff=3.5` holds the flight that many seconds after its start, and `?takeoff=go` allows it on a computer without a graphics chip.

The menu bar stays fixed at the top of the screen on every page. Over the sky it is see-through with a light shadow behind it; once the home page's heading reaches it, or as soon as any other page scrolls, it gets a dark background (`.site-header` in `global.css`, script at the end of `Base.astro`). The search box is transparent glass with a dark shadow (`.search-card` in `global.css`, on every page), and every button and field in it is blurred glass. On the home page the box itself is completely clear, with polished edges and a black shadow: the sky, the horizon and the sea show through it unchanged.

**Day and night.** The public site has a light theme by day and a dark one by night, following whether the Sun is up where the visitor is:
- **How it decides:** a small script at the top of `Base.astro` works out the Sun's height for the visitor's location and the current time before the page is drawn, so the page never flashes the wrong colours. It switches at sunrise and sunset (the Sun's top edge on the horizon), checking again every minute and whenever the tab comes back into view, and the colours fade across.
- **Where the visitor is:** in order: the location Cloudflare gives from their IP address (asked once a week from `/api/geo`, answered by the Pages Function and kept only in the visitor's own browser, not on the server); before that answer, the main city of their device's time zone (a list of about 80 common zones); otherwise a rough guess from the time zone's offset and region. Nothing asks the visitor for permission. On your own server there is no IP location, so the time zone is used.
- **What changes:** light theme: cream page, white cards, navy text, light frosted glass with navy selected buttons. Dark theme: night-sky navy page, deep blue cards, light text, gold for links, highlights and selected buttons, and smoky dark glass. The sky on the home page matches, and if the theme turns while the visitor is watching, it fades across too. The admin panel keeps its own light look.
- **Settings:** the colours of each theme are at the top of `global.css` (`:root` for day, `[data-theme="dark"]` for night). To see one regardless of the time or place, add `?theme=dawn`, `day`, `dusk` or `night` to any page address, and `&weather=clear`, `cloudy`, `overcast`, `fog`, `rain`, `snow` or `storm`. At night, `&moon=0` to `1` sets the Moon: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.

**Time of day and weather.** On top of light and dark, the site follows the time of day and the weather where the visitor is:
- **The sky:** on the home page the Sun stands at its real height for the visitor: dawn and dusk glow orange and rose, night has stars. Clouds cover as much of the sky as they do there now, with rain, snow, fog or thunderstorms (one soft flash every 7 to 16 seconds) and clouds drifting with the wind.
- **The Moon:** clear and cloudy nights show the Moon in its real shape for that date, worked out from the positions of the Sun and Moon (`packages/core/src/moon.ts`, checked against known new and full moons). It grows and shrinks through the month, is tilted by the visitor's latitude, and is upside down south of the equator, as it really looks there. It is placed from the page's own layout (`placeOf` in `scripts/place.ts`, tested with the measures of 12 real screens), clear of the menu bar and every line of text above the box: beside them where they end (on the left in Arabic), above those that are as wide as the box, and otherwise low over the sea, through the clear glass. It shows on every clear night, even when the real Moon is below the horizon. It fades behind thick cloud, rain and fog, and lights a path on the sea; around new Moon the sky is dark. The ball itself turns slowly, once in three minutes, while its lit shape stays the real one.
- **Shooting stars:** every 5 to 14 seconds one crosses the night sky when it is not overcast (`newMeteor` in `space-scene.ts`). `?theme=night&meteor=0.5` holds one still.
- **Airliners and birds:** behind the search box an airliner with GraceLink's logo passes (white with the blue logo in the light theme, navy with the golden one in the dark theme: `paintLivery` in `scripts/sky-life-models.ts`), close by or high up with a vapour trail behind the clouds; and a flock of gulls (`scripts/sky-life.ts`). They take turns and are never in the sky together: airliner, 7 to 16 seconds of empty sky, birds, another pause, and so on (`scripts/sky-turns.ts`, tested in `apps/web/test/sky-turns.test.ts`). They take the light of the sky: sunlit by day, orange at dawn and dusk, and at night dark, with lit windows, a lit tail and softly blinking lamps. They keep to the part of the sky that shows between the header and the search box. No birds in storms or heavy rain and snow, no high flights under thick cloud, and nothing in fog. The shapes are made in code and the logo's pictures are those of the header and footer (`public/brand`); all of it is loaded last. While something flies past, a kept copy of the sky lies behind it, of which one half is drawn again per frame, so every frame takes about the same time and the movement stays even; the sea waits with changing its sharpness (`scripts/pace.ts`). The pauses are `PAUSE` in `sky-life.ts`. For testing, `?fly=plane:0.5` (or `high:0.5`, `birds:0.5`) holds one that far along its way, and `?fly=plane:0.5,go` lets it fly on from there.
- **The page:** its ground colour is tinted at dawn and dusk (within 6° of the horizon) and turns a cooler grey in bad weather. Text colours stay readable throughout. The tints are in `global.css` under `data-phase` and `data-weather`.
- **Where the weather comes from:** [MET Norway](https://api.met.no/) (CC BY 4.0, commercial use allowed, no key; the credit is on the terms page, linked from the footer, and must stay). The browser asks this site's `/api/weather` every half hour, and only the server contacts MET Norway, with the place rounded to half a degree (about 50 km). Answers are cached until MET Norway says they expire. See `apps/api/src/weather.ts`.
- **The sea:** the horizon lies behind the clear glass of the search box (`BEHIND` in `scripts/place.ts`), so the water comes right up to it and under it. Breakers roll in, green where light shines through them, and break into foam of big and small bubbles that casts a shadow in the water; in the shallows the light draws threads on the sand below, and foam washes over the narrow beach that the slim footer stands on (`Coast.astro`, `scripts/coast.ts`, `scripts/coast-shader.ts`; `--beach` in `global.css` is its height). It is drawn live like the sky, with the same light and weather: orange at dawn and dusk, dark at night, grey under cloud, hazy in fog, with rain or snow, and higher waves in more wind. The water's surface is 40 real waves of different lengths, each moving at its natural speed, worked out once per picture into a small tile (`RIPPLES` in `coast-shader.ts`) that the picture then uses at several sizes. It downloads nothing and runs only while on screen. It starts at a moderate sharpness, times the graphics chip, and goes up to every pixel of the screen (4K at most) where there is time for it, or down on slow devices; the slowest get a still picture. With reduced motion it is a still picture; without WebGL2, plain sea and sand colours. The visa banner and home page widgets float over the water. Other pages have the same slim footer on navy. The colours are at the top of `coast.ts`; the sand is light with dark text in the light theme and dark with light text in the dark theme, so the footer stays readable.
- **If the weather is not known** (service down, or no answer yet), the sky shows a few clouds.
- **On your own server** the place is the main city of the visitor's time zone, so a visitor in Manchester sees London's sky and weather.

- **How the sky and space are drawn:** live, in the browser, with WebGL2 (`apps/web/src/scripts/space-scene.ts` and `space-shader.ts`). Nothing is a video or a frame sequence, so the picture is sharp on every screen, from a phone to a 4K monitor, and fits any shape. It has day and night sides, clouds and their shadows, city lights, ocean glints, the Sun with its glare, the real stars and the Milky Way. The colours of the air are not painted but worked out from how air, haze and ozone scatter sunlight (`atmosphere.ts`), so the blue of the day, the red of a sunset, the dusk and the thin blue edge seen from space all come from the Sun's height. Everything is lit in real light values and brought to the screen by one tone curve (`SHOWN` in `space-shader.ts`), which the airliner and the birds share. Close to the ground there is a blue sky by day, or by night a sunset turning to a starry sky with the city's glow on the horizon, and a layer of clouds (`CLOUD_ALT` in `space-shader.ts`): a deck seen from above, mist while passing through it, and from below real volumes, heaped and creased like cumulus, with sunlit tops and shaded, flat undersides, orange at sunset and silver around the Moon at night. Those are drawn separately (`PUFFS` in `space-shader.ts`): while the camera rests, a sharp picture of them is made a strip per frame, about every second, and fades into the next while the wind carries both along, so no single frame has much more to do than another (`PUFF_PIXELS` and `PUFF_TIME` in `space-scene.ts`).
- **Maps** (`apps/web/public/space/v2/`): Earth day map at 2K, 4K and 8K, night lights and clouds at 2K and 4K, the Milky Way, the stars, and the Moon (loaded only for a night sky). A light 2K set (about 0.5 MB) loads first, after the page has finished loading. Sharper maps follow when a visitor starts to fill in the search, and only when the screen can show the difference and the device has the memory: 8K only on screens large enough and devices reporting at least 8 GB, nothing beyond 2K on 2G/3G connections. Made from the sources by `python3 tools/make-space-assets.py <source folder>` (needs numpy, Pillow and OpenEXR; the top of the file names the sources).
- **Credits:** the Earth by day is NASA's [Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/) (Reto Stöckli). City lights and clouds come from [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0). The Moon ([CGI Moon Kit](https://svs.gsfc.nasa.gov/4720)) and the Milky Way ([Deep Star Maps 2020](https://svs.gsfc.nasa.gov/4851), Gaia DR2: ESA/Gaia/DPAC) come from NASA's Scientific Visualization Studio, the stars from the [Bright Star Catalogue](http://tdc-www.harvard.edu/catalogs/bsc5.html). CC BY needs the credit shown, so the credits are on the terms page (`/terms/#credits`), linked from the footer of every page, and must stay.
- **Speed:** the page itself comes first, on plain sky and sea colours; the heading is its largest element. The scene starts after the load event and fades in with its first picture. It draws only while something moves and the sky is on screen, caps pixel density at 2 and the canvas at 3840 × 2160 pixels, and draws fewer pixels by itself if a device cannot keep up. During the flight, when every frame is a new picture, it draws 0.75 times as many pixels each way, and the sea stands still once it is sinking. `/space/v2/*` is cached for a year, so a new version of the maps goes in a new folder (`v3`).
- **Fallback:** without WebGL2 or JavaScript the plain colours stay. With reduced motion the sky and the sea are still pictures. With Data Saver on, the maps of the Earth are not loaded.
- **Text:** the heading, the line below it and the flashing titles above the Search button come from **Admin → Content → Homepage banners** (one title to a line, in English and Arabic), or from `hero.*` and `home.flash` in `apps/web/src/lib/i18n.ts`. The words on the flight are `takeoff.*` and `results.searching`. All of them can be overridden on the admin Translations page.
- **What moves by itself:** in space the Earth turns slowly (`SPIN_RATE` in `space-scene.ts`, degrees per second; a full turn in 4 minutes). By the sea the low clouds drift and change shape instead (`WIND`). While nothing else moves, the scene draws about 30 times a second, and never off screen or in a background tab. The Sun's path between the ground and space, by day and by night, is `SUN_ANGLE_DAY` and `SUN_ANGLE_NIGHT`; the camera and the Earth follow the other keyframes at the top of the file.

**Every screen size.** The public site and the admin panel are checked from 320-pixel phones to 4K and ultra-wide monitors, upright and sideways, in English and Arabic:
- **Text and spacing** are in `rem`, so everything keeps its proportions and follows the visitor's own text size. Above Full HD the whole page grows gently with the screen (`html { font-size }` in `global.css` and `admin.css`): about 1.2 times at 2560 × 1440 and 1.5 times at 3840 × 2160.
- **The home page** (`.home` in `global.css`): the search box stands in the middle of the screen, and from about 390 × 844 (phones) and 1024 × 768 the whole page fits on it, footer included. On smaller phones the footer goes on a little below the edge. On very low screens (667 × 375 and less, sideways) the box is higher than the free room, so it starts right below the heading.
- **The search box** (`global.css`): two fields to a row on phones, one row from 760 pixels, tighter columns up to 1079 pixels so dates and city names fit, and a lower box, header and footer on phones held sideways (`max-height: 480px`).
- **Notches:** pages reach under a phone's notch, and `--edge` (the side margin) keeps text and buttons clear of it.
- **iPhones** zoom in when a small field is tapped; a line in `Base.astro` stops that, and pinching to zoom still works.
- **The admin panel:** wide tables scroll inside their own card, never the whole page, and charts are drawn at the width they have (`DailyBars.tsx`).

## Deployment

The recommended home is **Cloudflare on gracelinktravel.com**, described below. It uses:

| Cloudflare product | What it does here |
|---|---|
| Workers | The API (`apps/api`): search, checkout, bookings, admin |
| D1 | The database: connectors, encrypted keys, bookings, payments, invoices, ledger, content |
| Pages + a Pages Function | The site and admin panel, with `/api/*` sent to the Worker on the same domain |
| Workers Rate Limiting | Per-IP limits on public endpoints |
| Cron Triggers | Every 15 minutes: booking clean-up, health checks, data retention |
| Cache API | Cached searches and partner responses |
| Email Service | Booking confirmation emails |

**On your own Linux server** (like labayak.com), one command installs everything, including Docker:

```bash
git clone --branch main https://github.com/isabella-grimes/Gracelink_ota.git && cd Gracelink_ota
sudo deploy/server/install.sh test.gracelinktravel.com --test     # a test server; drop --test for the real site
```

See [deploy/server/README.md](deploy/server/README.md) for DNS, updates, back-ups and connecting your APIs. Configure SMTP for booking notifications when self-hosting.

### 1. Backend: Cloudflare Worker + D1

```bash
cd apps/api
npx wrangler login
npx wrangler d1 create gracelink            # copy the database_id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put ENCRYPTION_KEY      # openssl rand -base64 32  (keep a safe copy)
npx wrangler secret put SETUP_TOKEN         # a long random string
npx wrangler secret put IP_HASH_SALT        # another random string
# "vars" in wrangler.jsonc already use https://gracelinktravel.com and bookings@gracelinktravel.com
npm run deploy
```

### 2. Booking emails: Cloudflare Email Service

The sender domain has to be onboarded once:

```bash
npx wrangler email sending enable gracelinktravel.com
npx wrangler email sending list             # gracelinktravel.com should be listed
```

This adds the DNS records Cloudflare needs to send for the domain. If gracelinktravel.com already sends email through another service (for example a Hostinger mailbox), check the domain's SPF record afterwards: there must be a single SPF record that includes both senders.

### 3. Site: Cloudflare Pages

The site is static. `/api/*` is served by the Pages Function in `apps/web/functions/api/[[path]].ts`, which forwards to the Worker through a **service binding** named `API` (declared in `apps/web/wrangler.toml`). Same origin means the admin session cookie can be `SameSite=Strict` and no CORS is needed.

Direct upload (simplest):

```bash
npm install
SITE_URL=https://gracelinktravel.com API_BUILD_URL=https://gracelink-api.<account>.workers.dev npm run build:web
cd apps/web && npx wrangler pages deploy dist --project-name gracelink-web --branch main
```

Git integration (needed for the admin "Rebuild site" button, because Pages deploy hooks only exist for Git-connected projects):

- Root directory: `apps/web`
- Build command: `cd ../.. && npm ci && npm run build:web`
- Build output directory: `dist`
- Production branch: `main`
- Variables: `SITE_URL=https://gracelinktravel.com`, `API_BUILD_URL`, and `NODE_VERSION=22`
- Service binding: Settings → Bindings → Service binding `API` → `gracelink-api` (or keep it in `wrangler.toml`)
- Then create a deploy hook (Settings → Builds → Deploy hooks) and paste it in **Admin → Settings → Site rebuild**.

Builds of other branches are preview builds: they get `noindex` on every page and a `robots.txt` that blocks everything, so they never compete with the real site in search engines. They use the same API, so treat them as internal.

### 4. Domain: gracelinktravel.com

In the Pages project, open **Custom domains** and add `gracelinktravel.com` and `www.gracelinktravel.com`. Cloudflare then points the domain at the new site.

**Today gracelinktravel.com shows a website hosted at Hostinger.** Adding the domain to Pages replaces the records for `gracelinktravel.com` and `www`, so that site stops being shown there. Email (MX) records are not changed. Do this step when you are ready to switch.

Optional extra lock on the admin panel: Cloudflare Zero Trust → Access → add a self-hosted application for `gracelinktravel.com/admin` and `gracelinktravel.com/api/admin`, allowing only your team's email addresses. Do not put `/api/payments/stripe/webhook` behind Access, or Stripe cannot reach it.

### 5. First configuration in the admin panel

Open `https://gracelinktravel.com/admin/`, enter `SETUP_TOKEN` and create the super admin. Then:

1. **Partner APIs**: connect the referral partners you have a key for. See [Partner APIs](#partner-apis). Travelpayouts widgets go in **Content → Official partners** instead: see [Our official partners](#our-official-partners).
2. In **Settings**, review manual fallback rates and optionally enable automatic display rates. See the [Phase 2 checks](PHASE2.md) before enabling sales.
3. **Content**: review contacts, popular routes (shown as related routes on route pages) and destinations (their own pages), add your partner widgets under **Official partners**, then **Rebuild site**. The home page does not list popular routes or destinations.
4. **My account** (bottom of the menu): set up your authenticator app. Then **Users & audit**: add managers (manage connectors, content, settings, bookings) and viewers (read-only), and switch on **Everyone must use an authenticator app**. See [Two-step login](#two-step-login-authenticator-app).
5. **Direct selling** (to sell tickets and rooms yourself): Duffel and/or LiteAPI, Stripe, company and VAT details, pricing, then switch on online booking. See [Direct selling](#direct-selling-own-ota).
6. **GraceLink fares** (optional): flights your own team issues, booked over WhatsApp. See [GraceLink fares](#gracelink-fares-flights-issued-by-your-team-booked-over-whatsapp).
7. **Visa services** (optional): KSA exit/re-entry and related requests, sent to your team on WhatsApp, and instant visa checks through Muqeem's Tamreer API. See [Visa services](#visa-services-ksa-visa-requests-on-whatsapp-and-instant-visa-checks).
8. **Hotel APIs** (optional): connect hotel partners: LiteAPI from **Partner APIs**, or any other hotel API with the wizard. See [Hotel APIs](#hotel-apis).

Updating an existing deployment: run `npm run db:migrate:remote` in `apps/api` before `npm run deploy`, so new migrations are applied.

## Direct selling (own OTA)

GraceLink sells flights and hotels itself: the customer pays GraceLink, GraceLink buys the ticket or room from a booking supplier and keeps the difference as its margin. Tours work differently: the customer books on GraceLink's site but pays Viator, and GraceLink earns a commission (see [Viator as a booking supplier](#viator-as-a-booking-supplier)).

### How a booking goes

1. Search results show GraceLink's own offers (from Duffel and LiteAPI) marked "Sold by GraceLink" with a **Book now** button, next to partner results with **Book on [partner]**.
2. **Checkout** (`/checkout/`): the price is checked again with the supplier, the customer enters passengers (names as in the passport; passport details when the airline needs them) or one lead guest per hotel room, contact details and accepts the terms.
3. **Payment**: the customer pays on Stripe's own page. The card is only **authorised** (held), not charged yet. Card numbers never reach GraceLink.
4. **Booking**: when Stripe reports the authorisation (webhook), GraceLink orders the ticket or room from the supplier.
   - The supplier confirms: the card is charged, the invoice is issued, the sale is entered in the books and the customer gets a confirmation email.
   - The supplier refuses (sold out, higher price, worse hotel cancellation terms or meals): the hold on the card is released. The customer pays nothing.
   - The outcome is unclear (timeout, network error): the booking goes to **Needs attention** and nobody is charged until a person checks. For LiteAPI, **Ask the supplier and finish** looks the booking up by reference. GraceLink never orders twice by guessing.
   - The supplier has the order but the airline has not confirmed it yet (LiteAPI flights): the card stays on hold and GraceLink keeps asking. After a day it goes to **Needs attention**.
5. **Manage booking** (`/booking/`): the customer sees the booking and tickets, and downloads the confirmation (English or Arabic) and the invoice as PDF, with the booking reference (GL + 8 characters) and their email.

Each booking moves through these statuses, each move checked against the current one so two processes can never both act on a booking:

| Status | Meaning |
|---|---|
| Awaiting payment | Checkout created, the customer is on Stripe's page |
| Authorised | Card held, not charged |
| Booking | Ordering from the supplier |
| Confirmed | Ticket issued and card charged |
| Failed | Supplier refused; hold released |
| Expired | Not paid in time |
| Cancelled | Cancelled after confirmation (see refunds) |
| Needs attention | Outcome unknown or partly done: a person must check |

### Setting it up

1. **A booking supplier**, one or more:
   - **LiteAPI (flights and hotels):** see [LiteAPI as a booking supplier](#liteapi-as-a-booking-supplier).
   - **Viator (tours):** see [Viator as a booking supplier](#viator-as-a-booking-supplier).
   - **Duffel (flights): Booking suppliers → Duffel → Open connector.** Save an access token from the Duffel dashboard (Developers → Access tokens). A `duffel_test_` token books test flights only; use it until the whole flow works. Run **Test request**, then switch it on. For real tickets you need a live token and enough money in your Duffel balance.
2. **Payments.** Super admins save the Stripe **secret key** and **webhook signing secret**. Use a limited key (`rk_…`) with only these permissions: Checkout Sessions: Write, PaymentIntents: Write, Charges and Refunds: Write, Balance: Read. In the Stripe dashboard (Developers → Webhooks), add the endpoint shown on that page, `https://gracelinktravel.com/api/payments/stripe/webhook`, with these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`. **Test Stripe** checks the key and names any missing permission.
3. **Selling & pricing → Company.** Legal name, address, company number and VAT number as they should appear on invoices. Default: Grace Link Travel & Tourism Company Ltd., base currency GBP.
4. **Selling & pricing → Pricing.** A default markup (percentage, fixed amount per booking, or per passenger or room) and optional rules by airline, route, cabin or supplier, checked in order. The preview shows the customer price, your margin and VAT for any price.
5. **VAT.** Choose how VAT applies to your margin: "none", or "margin includes VAT" at a rate you set (as in the UK Tour Operators' Margin Scheme). **Your accountant decides which applies**; nothing here is tax advice. VAT can be shown on invoices only once a VAT number is saved.
6. **Invoices.** Invoice and credit-note prefixes (numbers run without gaps: `GLT-2026-000001`), footer, terms, the terms link shown at checkout, how long passport details are kept after the trip (default 90 days), and the currencies customers can pay in.
7. **Selling & pricing → Online booking: on.** The checklist above the switch shows anything still missing.

   **Payment logos.** While online booking is on, the footer shows what customers can pay with: Visa, Mastercard, Apple Pay and Google Pay through Stripe, or only Visa and Mastercard when customers pay only LiteAPI or Viator. They come and go by themselves, without rebuilding the site (`/api/pay-logos`). If you switch Apple Pay or Google Pay off in the Stripe dashboard, take it out of that list in `apps/api/src/routes-public.ts` too.

### Running the business in the admin panel

- **Sales overview:** sales, margin, VAT, card fees, refunds and net margin per currency for any date range; checkouts and conversion; daily sales; top routes, hotels, airlines and suppliers.
- **Bookings:** every booking by status, with search. A booking shows its trip, passengers (passport numbers masked), payments, invoices, journal entries and full history. Managers can:
  - retry or re-check a booking with the supplier;
  - resolve **Needs attention** by asking the supplier (LiteAPI), attaching the supplier order (then the card is charged) or releasing the card hold;
  - cancel with the airline or hotel: GraceLink first shows the supplier's refund quote, then confirms it;
  - refund all or part of the payment through Stripe, which issues a credit note;
  - see refunds made by hand in the Stripe dashboard: they are recorded here too, with their credit note and journal entry. If a refund fails later, its credit note is marked void, the journal entry is reversed, and the booking shows an alert until you refund again or mark it as dealt with;
  - see card disputes (chargebacks), with the deadline to reply and a link to Stripe, where the evidence is sent. **Sales overview** and **Bookings** show the open ones at the top. The books are not changed for a dispute: record a lost one under Accounting;
  - resend the confirmation email and add notes for the team.
- **Invoices:** invoices and credit notes, each as a PDF, and the list as PDF or CSV.
- **Accounting:** double-entry books in each currency. Every sale, card fee, refund and supplier cost is posted automatically, once (a repeated event cannot post twice). Reports: profit and loss, VAT, trial balance (shows whether the books balance). Also: journal with PDF and CSV export, manual journal entries (must balance) and reversals, and your own accounts next to the standard ones.

### PDF downloads

| PDF | Who can download it | Where |
|---|---|---|
| Booking confirmation, in English or Arabic | Customer; every staff role | **Manage booking** page (in the language of the page); the booking in the admin (both languages) |
| Invoice, credit note (English) | Customer (invoice); every staff role | **Manage booking** page; **Invoices** and the booking in the admin |
| Sales report, accounting report, journal, list of invoices | Every staff role | **Download PDF** on each page, for the dates chosen there |

- The confirmation has names and ticket numbers, never passport numbers or birth dates. A cancelled booking, and one made with test keys, says in red that it is not valid for travel. For a tour it says that the ticket itself comes from the tour partner.
- The company details come from **Selling & pricing → Company**. An invoice keeps the details it was issued with.
- A list holds the newest 1,000 invoices or 5,000 journal lines. The PDF says so when there are more: choose a shorter period.
- The PDFs are made on the server (`apps/api/src/pdf`), with the fonts Inter and Cairo (SIL Open Font License, `apps/api/src/pdf/OFL.txt`). Nothing is sent to a PDF service. After changing the layout, `npx tsx apps/api/dev/pdf-samples.ts <folder>` writes one example of each.
- Making a PDF takes about 0.1 to 0.2 seconds of processor time, up to 1.5 seconds for the longest lists. That is more than Cloudflare's free Workers plan allows per request, so on Cloudflare this needs the paid plan.

### LiteAPI as a booking supplier

One LiteAPI (Nuitee) key sells both flights and hotels through GraceLink's own checkout.

1. **Booking suppliers → LiteAPI → Set up hotels.** Paste a sandbox key (`sand_…` or `sandbox_…`), keep "Save the same key for LiteAPI flights too" ticked, and press **Save key**.
2. Press **Test request**, then switch the connector on. Do the same under **Set up flights**.
3. Make a full test booking on the site with Stripe test keys. Sandbox bookings are marked "Test fare" and nothing real is booked.
4. To go live: replace the key with your `prod_…` **private key** (LiteAPI dashboard → API keys → Production) and choose under **Who takes the customer's card** how you are paid. Flights must also be activated on your LiteAPI account. Make one low-cost live booking first.

| Who takes the card | What you need | What you earn | Invoice and refunds |
|---|---|---|---|
| **You** (saved card or credit line) | Your own Stripe account, plus a card saved in the LiteAPI dashboard or a LiteAPI credit line | Your markup from **Selling & pricing** | GraceLink issues the invoice and refunds the customer |
| **LiteAPI** (Payment SDK) | The *Payment SDK key* from the same LiteAPI page (`pk_live_…` with a `prod_` key, `pk_test_…` with a sandbox key). No Stripe account of your own | The commission % set on the LiteAPI page; LiteAPI pays it out | LiteAPI charges and refunds the card. GraceLink books the commission and issues no invoice |

The dashboard also shows a "Secure auth public key". It is only for optional request signing and is not needed.

Good to know:
- **Money (you take the card):** the customer pays you through Stripe. LiteAPI charges your saved card or credit line for the cost price, so the books show it under *Suppliers payable* until you record paying that card.
- **Money (LiteAPI takes the card):** the card form opens on GraceLink's checkout, inside a frame from Stripe. Your markup rules are not added; the price already contains your commission. A hotel whose price would be below LiteAPI's public minimum is left out, so if few hotels appear, raise the commission. LiteAPI ignores the commission % for flights unless flight margins are switched on for your account, and may add its own payment fee, which the customer sees before paying. The books show the commission as *Commission receivable (LiteAPI)* until you record the payout. If LiteAPI does not state a commission, nothing is posted.
- **Price floor:** with "Never sell below LiteAPI's suggested selling price" on, a hotel is never sold below that price, even if your markup is lower.
- **Fees at the hotel:** taxes the guest pays on arrival are shown in results, at checkout and on the booking.
- **Live results:** flights and hotels appear on the page while LiteAPI is still searching. See [How fast a search is](#how-fast-a-search-is).
- **Flight payment mode:** leave it on *Automatic* unless LiteAPI support says your account needs another setting.
- **Families** can enter each child's age and select rooms. Multi-city flights still use separate searches. LiteAPI does not list e-ticket numbers, so the airline reference is shown instead.
- This is separate from the [LiteAPI hotels](#liteapi-hotels) partner connection, which sends travellers to LiteAPI's own booking site. Switch on one of the two for hotels, otherwise the same hotel can appear twice.

### Viator as a booking supplier

Tours, activities and attraction tickets, booked and paid without leaving gracelinktravel.com. Viator (a Tripadvisor company) takes the card in its own form, sends the ticket by email, looks after the customer and pays refunds. GraceLink earns the commission. No Stripe account of your own is needed for this.

**What the customer does:** searches tours → **See dates and book** → reads the tour page → picks a date and travellers, then a time → answers the operator's questions (names, pickup, flight number, weight and so on, only what that tour needs) → pays → gets the ticket. Some operators confirm by hand: the booking then waits for up to 72 hours and finishes by itself.

**Setting it up**
1. Ask Viator for **Full Access + Booking Affiliate**: write to affiliateapi@tripadvisor.com or your account manager. A normal affiliate account (Basic Access) cannot book. Say that you use their iframe payment form (`VIATOR_FORM`) and give your website address.
2. **Booking suppliers → Viator → Open connector.** Save the **sandbox** key, press **Health check** and **Test request**, then switch it on. Online booking must be on under **Selling & pricing**. While the sandbox is on, visitors see test tours, so test on a test site or switch it off afterwards.
3. Make one sandbox booking with a [Stripe test card](https://docs.stripe.com/testing) and cancel it under **Bookings**. Viator asks for both.
4. Pass [Viator's certification](https://partnerresources.viator.com/travel-commerce/certification/): a back-end and a front-end form, sent to their API team. They also ask for a yearly PCI self-assessment (**SAQ A** with its attestation) from your company.
5. Save the **live** key, choose **Live**, press **Save**, and make one low-cost real booking first.
6. Switch off the affiliate Viator connection under **Partner APIs**, so the same tour is not offered in two ways.

**Good to know**
- **Prices** are Viator's; your markup is not added. Customers pay in GBP, USD or EUR. Visitors with another currency, such as SAR, see converted prices and are charged in the fallback currency; the tour page says so.
- **The books** show the commission Viator states as *Commission receivable* until you record its payout. If Viator states none, nothing is posted. No GraceLink invoice is issued, because Viator is the seller on the card statement.
- **Viator's name** may not appear on your site, except on tickets and reviews. The site therefore says "our tour partner". Keep it that way in your own texts, and do not put it in the seller name.
- **Unclear outcome** (for example a timeout after paying): the booking is never sent twice. GraceLink asks Viator what happened, and after a while the booking goes to **Needs attention**.
- **Cancelling:** under **Bookings**, "Get cancellation quote" shows what the customer gets back; Viator refunds the card. After the tour date only Viator's support can cancel.
- **Private answers** (passport, date of birth, weight) are encrypted, never shown to staff, and erased with the other passenger details.
- **Not included:** Arabic texts (Viator gives affiliates English only), pickup places that Viator lists without a name (tours that need one of those cannot be booked here), and Apple Pay or Google Pay (Viator's second payment option).

### Customers (CRM)

**Admin → CRM** keeps one record per person, matched by email address, then phone number.
- Everyone who starts a booking or sends a visa or service request is added by themselves, with a deal for each. A booking's deal becomes *Won* when it is confirmed and *Lost* when it is cancelled; an unfinished checkout stays under *New* so the team can follow it up.
- **Contacts:** search, tags, who looks after them, marketing consent, notes, calls, follow-up tasks with a date, WhatsApp/call/email buttons, and CSV export.
- **Deals:** a board from *New* to *Won* or *Lost*. A stage set by hand is kept.
- **Erase contact** removes the person from the CRM and the visitor log and keeps them from being added again from old bookings. Bookings and invoices stay, because the law requires those records.
- Viewers can look; managers can change, export and erase.

### Visitors: IP address and location

**Admin → Logs → Visitors** shows who opened a page, searched, clicked to a partner, started a checkout or sent a request: time, IP address, approximate city and country, page, where they came from, and device. **Outbound clicks** shows the same place and IP address.
- On Cloudflare the place comes with the request. On your own server it is looked up in a local file, [DB-IP City Lite](https://db-ip.com) (CC BY 4.0, credited on the terms page), so visitors' addresses are not sent to a location service.
- Places are approximate; a VPN or mobile network can show another city. Known bots are left out.
- IP addresses are personal data under UK GDPR. They are deleted after 30 days (**Settings → Keep visitors' IP and place**; 0 switches the log off), viewers see shortened addresses, and the terms page tells visitors about it. Have your adviser check that wording.

### While online booking is off: WhatsApp

LiteAPI and Duffel flights and hotels that cannot be paid on the site (online booking is off, no way to take the card is set up, or the currency is not one you charge) still appear in the results, with **Book with GraceLink on WhatsApp** instead of **Book now**. The traveller sends the choice to your team with a reference code; nothing is booked or paid on the site.

- The price is the same one online booking would use, so **set your markup first** (**Selling & pricing → Pricing rules**). With no markup, customers see your cost price. The supplier's page warns you about this.
- Requests are listed under **GraceLink fares → WhatsApp requests**, with the trip, the price the customer saw and, when you take the payment, your cost. They go to the number set there, or to the contact WhatsApp number.
- Offers from a test or sandbox key are not shown, because their prices are not real.
- To hide a supplier completely, switch its connector off.

### No **Book now** button, although the supplier test works

**Book now** needs both of these:
1. **Selling & pricing → Online booking** is **On**.
2. There is a way to take the customer's card: Stripe under **Payments**, or on the LiteAPI page "The customer pays LiteAPI" with the Payment SDK key.

The supplier's page shows a notice naming what is missing. The number next to a partner's name on the results page counts only offers travellers can see.

### Who can do what

| Role | Sales, bookings, invoices, accounting | Booking actions, pricing, company, VAT | Stripe keys |
|---|---|---|---|
| Viewer | read | | |
| Manager | read | yes | |
| Super admin | read | yes | yes |

Passenger details are encrypted in the database. Managers see birth dates and the last 4 digits of passport numbers; viewers see names only. Passport details are erased automatically after the retention period. Bookings that never happened lose their passenger details after 30 days.

### More suppliers

Every booking supplier implements one interface (`BookingSupplier` in `packages/core/src/booking/supplier.ts`): get and re-price an offer, create an order, read an order, quote a cancellation and confirm it. The checkout, payments, invoices and accounting work the same for every supplier.
- **Duffel:** flights, built in.
- **LiteAPI:** flights and hotels, built in.
- **Viator:** tours, built in. The customer pays Viator.
- **Amadeus:** Amadeus closed its Self-Service APIs in July 2026; booking needs an Amadeus Enterprise agreement, which comes with its own API access and documentation.
- **Sabre:** needs a Sabre agency agreement and a Pseudo City Code (PCC).

Neither Amadeus nor Sabre publishes its booking API terms openly, so their adapters are written once the contract and documentation arrive. The admin page **Booking suppliers** lists what each one needs.

## GraceLink fares: flights issued by your team, booked over WhatsApp

[العربية](#بالعربية-أسعار-جريس-لينك-والحجز-عبر-واتساب) · the same guide in Arabic is below.

Some flights can be sold by the GraceLink team instead of a partner. The traveller picks the flight on the site, presses **Book with GraceLink on WhatsApp**, and WhatsApp opens with the flight details and a reference code already written. They press send, and your team takes it from there (confirming the fare, payment and ticketing happen outside the site).

Set it up in **Admin → GraceLink fares** (managers and super admins):

1. Switch it **on** and enter the WhatsApp number that receives requests (international format, for example `+966 55 043 0050`). Leave it empty to use the WhatsApp number from **Content → Contact details**. Save.
2. **Own fares**: add the fares you sell. Each fare has an airline, route (airport or city code: `LON` matches `LHR`, `LGW` and so on), round trip or one way, cabin, a window of departure dates, outbound and return flight numbers and times, price per adult (child price optional, infant price optional), currency, baggage and a short note in English and Arabic. On a matching search the fare shows as an offer from **GraceLink Travel** with an **Issued by GraceLink** badge. The total is worked out from the per-traveller prices.
3. **Rules**: mark partner results your team can also ticket, by airline, origin and destination (an empty list means any). Matching partner offers keep **Book on [partner]** (you still earn the affiliate commission) and get a second button, **Or book with our team on WhatsApp**.
4. **WhatsApp requests**: every press of a WhatsApp button is logged with its reference code, the flight, travellers and the price the traveller saw. Find the reference from the WhatsApp chat, then set the status (new, contacted, ticket issued, cancelled) and a note such as the PNR. The dashboard shows the number of requests and how many were issued.

Changes apply to searches straight away, with no rebuild. Nothing about this setup (the WhatsApp number, fares or rules) is published in the public content API; the number only appears in the redirect a traveller asks for.

Things to know:

- A request is logged when the traveller presses the button, before they press send in WhatsApp, so some requests will have no matching chat.
- The site shows the fare as entered; it does not check seat availability. Keep the date windows and prices current, and confirm with the traveller before issuing.
- The link uses `https://wa.me/<number>?text=…`, which works with the WhatsApp app or WhatsApp Web and needs no WhatsApp Business API account.

An Arabic version of this section follows.

<div dir="rtl" lang="ar">

### بالعربية: أسعار جريس لينك والحجز عبر واتساب

يستطيع فريق جريس لينك بيع بعض الرحلات بنفسه بدلاً من الشريك. يختار المسافر الرحلة في الموقع ويضغط زر **احجز مع جريس لينك عبر واتساب**، فيفتح واتساب برسالة جاهزة فيها تفاصيل الرحلة ورقم مرجعي. يضغط المسافر «إرسال»، ثم يتولى فريقكم الباقي. تأكيد السعر والدفع وإصدار التذكرة كلها تتم خارج الموقع.

يتم الإعداد من صفحة **GraceLink fares** في لوحة الإدارة، وهي متاحة لحسابات Manager و Super admin. لوحة الإدارة باللغة الإنجليزية، لذلك كُتبت أسماء الحقول والأزرار أدناه كما تظهر فيها.

1. **التفعيل ورقم واتساب:** شغّل المفتاح في أعلى الصفحة، وأدخل الرقم الذي يستقبل الطلبات في حقل **WhatsApp number for booking requests** بالصيغة الدولية، مثل <span dir="ltr">`+966 55 043 0050`</span>. إذا تركت الحقل فارغاً يُستخدم رقم واتساب المحفوظ في **Content ← Contact details**. ثم اضغط **Save**.
2. **Own fares (أسعاركم الخاصة):** أضف كل سعر تبيعونه بزر **+ Add**. لكل سعر: شركة الطيران، والمسار (رمز مطار أو مدينة، فرمز `LON` يشمل `LHR` و `LGW` وغيرهما)، وذهاب وعودة أو ذهاب فقط، والدرجة، وفترة تواريخ المغادرة، وأرقام الرحلات وأوقاتها ذهاباً وعودة، وسعر البالغ (سعر الطفل وسعر الرضيع اختياريان)، والعملة، والأمتعة، وملاحظة قصيرة بالعربية والإنجليزية. عند بحث مطابق يظهر السعر عرضاً من **GraceLink Travel** عليه شارة **صادرة من جريس لينك**، ويُحسب الإجمالي من أسعار المسافرين.
3. **Rules (القواعد):** حدّد عروض الشركاء التي يستطيع فريقكم إصدارها أيضاً، حسب شركة الطيران ومطار أو مدينة المغادرة والوصول. القائمة الفارغة تعني «أي». يبقى في هذه العروض زر **احجز عبر [اسم الشريك]**، فتبقى عمولة الإحالة محسوبة لكم، ويُضاف زر ثانٍ: **أو احجز مع فريقنا عبر واتساب**.
4. **WhatsApp requests (طلبات واتساب):** تُسجَّل كل ضغطة على زر واتساب مع رقمها المرجعي والرحلة وعدد المسافرين والسعر الذي رآه المسافر. ابحث عن الرقم المرجعي الوارد في محادثة واتساب، ثم اضغط **Update** واختر الحالة: New (جديد)، أو Contacted (تم التواصل)، أو Ticket issued (صدرت التذكرة)، أو Cancelled (ملغى)، وأضف ملاحظة مثل رقم الحجز PNR. تعرض لوحة التحليلات عدد الطلبات وعدد ما صدرت تذاكره منها.

تظهر التغييرات في نتائج البحث فوراً دون إعادة بناء الموقع. ولا يُنشر شيء من هذا الإعداد (رقم واتساب والأسعار والقواعد) في واجهة المحتوى العامة؛ يظهر الرقم فقط في رابط التحويل الذي يطلبه المسافر بنفسه.

ملاحظات:

- يُسجَّل الطلب لحظة ضغط المسافر على الزر، قبل أن يضغط «إرسال» في واتساب، لذلك قد لا تجد لبعض الطلبات محادثة مقابلة.
- يعرض الموقع السعر كما أدخلتموه ولا يتحقق من توفر المقاعد. حدّثوا الأسعار وفترات التواريخ باستمرار، وأكّدوا مع المسافر قبل إصدار التذكرة.
- الرابط بصيغة <span dir="ltr">`https://wa.me/<number>?text=…`</span>، ويعمل مع تطبيق واتساب أو واتساب ويب، ولا يحتاج إلى حساب WhatsApp Business API.

</div>

## Global visas and general services

The **Visa** button in the search box has two options:

- **Global visa:** the traveller enters their passport country, destination, arrival date and number of travellers, and carries on at `/visa/apply/`: the trip, the travellers (names, birth dates, passport expiry dates), then contact details. The application is saved and WhatsApp opens with a summary and a reference code (`GV…`).
- **KSA visa services:** the services of the next section.

The **General services** button lists your own services. "Services for KSA residents" is the first; the list also has its own page, `/services/`.

Set it up in **Admin → Visa & services**:

1. **Global visas:** nothing about visa rules, fees or times is built in. Without any entry, travellers can apply for every country: they give the purpose of the trip and your team replies. To offer a visa with a name, price note, processing time and documents, add it here with the destination's two-letter code, and the passports it is for (empty = all). Check each entry against the destination's official source and keep it up to date.
2. **General services:** add, hide and reorder services. Each opens the KSA residents page, a short request form (reference `SR…`), or a link.
3. **Requests:** all requests in one list. Birth and passport dates of visa applications are stored encrypted, are left out of the WhatsApp message, and are shown to managers on request (each look goes in the audit log). They are erased 60 days after the trip; change that under Global visas.

## Visa services: KSA visa requests on WhatsApp and instant visa checks

[العربية](#بالعربية-خدمات-التأشيرات) · the same guide in Arabic is below.

The site has a visa page (`/visa/` and `/ar/visa/`). It is linked in the header and the footer, and behind the search box's **Visa** and **General services** buttons. A resident picks a service (exit/re-entry single or multiple, extension, final exit, or a status inquiry), enters their name and mobile number, and presses **Send to our team on WhatsApp**. The iqama number, nationality, visa duration, travel date and notes are optional. WhatsApp opens with the request and a reference code such as `VSP0U0M7DXWJ`; they press send and your team takes it from there.

Set it up in **Admin → Visa & services** (managers and super admins):

1. Switch it **on**, enter the WhatsApp number that receives visa requests (empty = the contact WhatsApp number), and keep or change the official check link. Save.
2. **KSA services**: edit the names and descriptions in English and Arabic, reorder them, hide some, or add your own. No fees are built in; add a price note if you want to show them. Turn on **Ask for the visa duration** for services that need it. A link can preselect a service: `/visa/?service=final_exit`.
3. **Requests**: every request is listed with its reference, service, name, mobile number, the last 4 digits of the iqama number and the other details. Set the status (new, contacted, in progress, done, cancelled), add a team note, and delete requests you no longer need.

Privacy: the full iqama number only goes into the traveller's own WhatsApp message; the database keeps the last 4 digits. The form asks for consent to keep the name and mobile number, has a hidden spam trap, and allows 10 requests a minute per visitor. Every status change and deletion is in the audit log.

### Instant visa checks with Muqeem's Tamreer API

Tamreer is the API of Muqeem's Visa Validity Portal (vv.muqeem.sa → **Direct Integration (API)**). It answers whether a person can enter Saudi Arabia on their visa:

- **Residents:** the exit/re-entry visa, looked up by iqama number or visa number plus one matching detail (passport number, birth date, iqama or visa expiry date, or the other number).
- **Visitors:** the visit visa, looked up by visa number or border number plus birth date.

It does not issue or extend visas; those requests still come to your team through the form above. The platform follows "Tamreer REST Services – Integration Guide" v1.2: sign-in with App ID and App Key, then `er/check` and `visit/check` with the token.

Set it up in **Admin → Visa & services → Muqeem check**:

1. On vv.muqeem.sa, open **Direct Integration (API)**, add an application (or use yours) and copy its **App ID** and **App Key**.
2. Paste them under **App ID and App Key** and press **Save keys**. They are encrypted, shown only masked, and never sent to the website. Press **Test sign-in**.
3. Switch **staff can run checks** on, keep **Environment: Test**, and save. Try **Check a visa for a customer** with the guide's test data, for example iqama `2000000001` with birth date `1999-01-02` (can enter) or iqama `2000000000` with passport `AA1234567` (cannot enter).
4. Set the **Daily limit** (all checks, protects your prepaid balance) and switch **Environment** to **Live** when you are ready.
5. Optional: switch on **Website visitors can check a visa**. A "Check a visa now" form then appears on the visa page. The visitor enters two matching details and gets the result with every detail of the visa, a preview of the report, **Download Report** (a one-page PDF with your logo, in English and Arabic) and **Print Report**. If you prefer to keep the name, passport number and birth date to your team, switch **Visitors see every detail and can download or print the report** off: visitors then see only the decision, status, type and dates. Each visitor gets a limited number of checks per hour (5 by default), and one number can be checked 6 times a day. After a check, visitors can ask your team on WhatsApp (the message holds only the decision and the report reference), or open the request form for the service you choose (default: extend an exit/re-entry visa).

What to know:

- **Cost:** each check is billed by Tamreer from your prepaid package. Tamreer's published fees run from SAR 3.00 down to SAR 0.50 per check depending on the package, plus VAT, and are marked as subject to final approval. Checks are never retried automatically.
- **Public checks:** check that your Tamreer terms allow offering checks to the public before you switch them on. Tamreer's service profile names airlines and ground handlers as its users.
- **Speed:** as soon as somebody touches the check form (on the website or in the admin panel), the server signs in to Tamreer and opens the connection, so pressing **Check** only waits for Tamreer's answer to the check itself. Signing in is not a check. The sign-in is kept, encrypted, for as long as it is valid, and connections to partners are kept open and used again on your own server. The PDF is made as soon as the result is shown, so the download starts at once.
- **The report:** the same for your team and for visitors. Its reference (for example `VCK3F9A2LQ7Z`) is also in the **Check log**. It carries your logo, your offices' phone numbers (Admin → Content → Contacts) and the time of the check, says where the details come from, and says that it is not a visa and not a government document. Reports made in the Test environment are marked **TEST DATA**.
- **What the details mean:** the result and the report also explain the visa status in plain words, count the days left until the return-before date (or the visit visa's expiry), and warn when the iqama has expired or ends before the return date. These are worked out from the same answer, so they cost nothing extra. They never decide about entry: only Tamreer's own answer does, and when the two disagree the text says so.
- **Privacy:** the **Check log** keeps the last 4 digits, the result and the time; no names, passports or birth dates. Answers are never written to the logs, and reports are not stored: the page holds a sealed copy that works for 30 minutes, and the PDF is made from it on request. Nobody can make a report with other details, because a changed copy is refused.
- **Unconfirmed:**
  - **Test sign-in:** the guide lists the sign-in path on both hosts. A probe without keys showed only the production one answering as a public sign-in, so test checks sign in on the production host. Switch **Test: sign in on** if yours works differently.
  - **No match:** the guide doesn't show the answer when nothing matches; the platform treats a `success: false` answer as "not found".

**Muqeem's other API.** Elm also sells Muqeem's main API to establishments, directly and through Rabet, for passport operations on residents under their own sponsorship: issuing, extending and cancelling exit/re-entry visas, final exit, and iqama services. That is the sponsor's back office, not part of this platform.

<div dir="rtl" lang="ar">

### بالعربية: خدمات التأشيرات

في الموقع صفحة للتأشيرات (<span dir="ltr">`/ar/visa/`</span>)، وروابطها في أعلى الموقع وأسفله، وخلف زرّي «التأشيرات» و«خدمات عامة» في مربع البحث. يختار المقيم الخدمة (خروج وعودة مفردة أو متعددة، أو تمديد، أو خروج نهائي، أو استعلام عن حالة تأشيرة)، ويكتب اسمه ورقم جواله، ثم يضغط **أرسل إلى فريقنا عبر واتساب**. رقم الإقامة والجنسية ومدة التأشيرة وتاريخ السفر والملاحظات اختيارية. يفتح واتساب برسالة فيها الطلب ورقم مرجعي، فيضغط «إرسال» ويتولى فريقكم الباقي.

الإعداد من صفحة **Visa & services** في لوحة الإدارة:

1. فعّل الخدمة، وأدخل رقم واتساب الذي يستقبل طلبات التأشيرات (إذا تُرك فارغاً يُستخدم رقم واتساب في بيانات التواصل)، ثم اضغط **Save**.
2. **Services (الخدمات):** عدّل الأسماء والأوصاف بالعربية والإنجليزية، أو رتّبها، أو أخفِ بعضها، أو أضف خدمات جديدة. لا توجد رسوم مدخلة مسبقاً؛ أضف ملاحظة سعر إن أردت عرض الرسوم.
3. **Requests (الطلبات):** تظهر كل الطلبات مع الرقم المرجعي والخدمة والاسم والجوال وآخر 4 أرقام من الإقامة. اضغط **Update** لتغيير الحالة وإضافة ملاحظة، و **Delete** لحذف الطلبات التي لم تعد تحتاجها.

الخصوصية: رقم الإقامة الكامل يُرسل فقط ضمن رسالة واتساب الخاصة بالمسافر، ونحتفظ بآخر 4 أرقام فقط.

#### التحقق الفوري من التأشيرات عبر «تمرير»

«تمرير» هي الواجهة البرمجية لبوابة التحقق من التأشيرات في مقيم (vv.muqeem.sa ← **الربط المباشر (API)**). تُظهر هل يستطيع صاحب التأشيرة دخول المملكة: تأشيرة الخروج والعودة للمقيم (برقم الإقامة أو رقم التأشيرة مع بيان مطابقة)، وتأشيرة الزيارة للزائر (برقم التأشيرة أو رقم الحدود مع تاريخ الميلاد). لا تُصدر «تمرير» التأشيرات ولا تمددها؛ تلك الطلبات تصل إلى فريقكم كما سبق.

الإعداد من **Visa & services ← Muqeem check**:

1. من بوابة مقيم افتح **الربط المباشر (API)** وانسخ **معرف التطبيق (App ID)** و**مفتاح التطبيق (App Key)**.
2. ألصقهما واضغط **Save keys**، ثم **Test sign-in**. يُحفظان مشفّرين ولا يُرسلان إلى الموقع.
3. فعّل **staff can run checks** واحفظ، وجرّب بيانات الاختبار في دليل الربط (بيئة **Test**)، ثم انتقل إلى **Live** عند الجاهزية، وحدّد **الحد اليومي** لحماية رصيد الباقة.
4. اختياري: فعّل **Website visitors can check a visa** ليظهر نموذج «تحقق من التأشيرة الآن» في صفحة التأشيرات. يدخل الزائر معلومتين متطابقتين فيرى النتيجة مع كل تفاصيل التأشيرة، ويمكنه تنزيل التقرير (PDF) أو طباعته. لإخفاء الاسم ورقم الجواز وتاريخ الميلاد عن الزوار أوقف الخيار **Visitors see every detail and can download or print the report**. تأكد أن شروط «تمرير» تسمح بإتاحة التحقق للجمهور.

كل عملية تحقق تُحسب من باقتكم المدفوعة مسبقاً، ولا يحتفظ السجل إلا بآخر 4 أرقام.

</div>

## Partner APIs

**Admin → Partner APIs** lists the referral partners in one place, filtered by flights, hotels, car hire, tours, transfers, insurance and eSIM. What you connect there is an ordinary connector: it also appears in **All connectors**, with versions, logs and the full settings.

**Ready to connect:** press **Connect**, enter the fields, **Save and test**, then switch it on.

| Partner | For | You need | Good to know |
| --- | --- | --- | --- |
| LiteAPI | Hotels | API key and your LiteAPI white-label domain | See [LiteAPI hotels](#liteapi-hotels) |
| Viator | Tours | API key: partner account → Tools → Affiliate API (Basic Access, no approval) | Prices are Viator's lowest ones for one person, shown as "from … per person". English titles only. Prices in 35 currencies, not SAR: those visitors see converted GBP prices |
| GetYourGuide | Tours | API access token from GetYourGuide | English and Arabic. No photos until they confirm the picture format |

**Links that must not be changed:** Viator pays commission only on its links left exactly as given, so GraceLink adds no sub-ID to them. Clicks are still logged here, but bookings appear only in your Viator account (campaign `gracelink`). GetYourGuide is set the same way until it confirms that a sub-ID may be added. For another partner with this rule, turn on **This partner's links must not be changed** in the connector's **Deep link** step.

**GetYourGuide photos:** its picture addresses contain `[format_id]`. Once GetYourGuide tells you the number to use, open **Settings → Test & map** and map `image` to `pictures[0].ssl_url` with the transform `replace:[format_id]=NUMBER`.

**Ask for access first:** Skyscanner, Booking.com, Agoda and Kiwi.com choose who may use their API. Their cards link to where you apply. Skyscanner and Booking.com also need a built-in connection, because their answers cannot be mapped without code.

**Travelpayouts** is not a search partner here: its widgets and banners go in the partners section of the home page (next chapter).

**Any other API:** pick a category to open the wizard, or import a connector file.

To add a ready-made partner in code: put its connector file in `examples/connectors` (a test checks every file there) and add an entry to `apps/web/src/admin/partner-list.ts`.

## Our official partners

The home page shows your Travelpayouts widgets and banners under the search box, in a row that moves from right to left like a train. This is the only place where the site uses Travelpayouts. Without any active partner the section is hidden.

**Add one:** **Admin → Content → Official partners → Add a partner**. In Travelpayouts, open the brand you joined, choose a widget or banner under **Tools**, copy its code and paste all of it. Give it the partner's name and a width, look at the **Preview**, press **Save**, then **Rebuild site**. The code already carries your Partner ID; clicks and earnings are counted in your Travelpayouts account, not in this admin panel.

| Code | Works as |
| --- | --- |
| Widget (`<script … src="https://tpwgt.com/content?…">` and similar) | The widget itself, to search or choose in |
| White Label, widget type (`…/wl_web/main.js?wl_id=…`) | Search form and results; choose the width **Large** |
| Banner (`<a href="…"><img src="…"></a>`) | A picture that opens the partner |

- **Moving it:** with a mouse, the train stops under the pointer and that widget can be used at once; drag it by a name, a gap or a picture. On a touch screen, swipe to move it and tap a widget to use it; tap anywhere else and the train goes on. The arrows line up the next or previous partner and the train waits 5 seconds there; the middle button stops and starts it. With "reduced motion" switched on in the device it does not move by itself.
- **Protected:** each widget runs in its own sandboxed frame (`apps/web/src/pages/partner-widget.astro`), cut off from the site's pages, cookies and admin session. Only scripts from Travelpayouts' own addresses are accepted, checked when saving and again in the frame. A widget whose script does not load is left out.
- **Speed:** a widget loads only when its card is about to be seen, and nothing moves while the section is off the screen.
- **Limits:** the frame gives widgets a storage that lasts only while the page is open. A widget that opens another site inside itself may not work there; use that partner's banner instead.

**Coming from an earlier version:** the Travelpayouts flight search, the "See prices on Aviasales" box and the price calendars were removed. The update deletes an existing connection with its saved token, request logs and clicks (`migrations/0011_delete_travelpayouts.sql`). Customers' WhatsApp requests and commission records are kept; backups made before the update still hold the old data.

## Hotel APIs

The search box always has these buttons: **Flights**, **Hotels**, **Rent a car**, **Tour packages**, **Visa** and **General services** (see [Global visas and general services](#global-visas-and-general-services)). Insurance, eSIM, transfers and "More" appear once one of their connectors is switched on. The list of always-on categories is `ALWAYS` in `apps/web/src/components/SearchForm.astro`.

- **Rent a car** asks for the pick-up city and the pick-up and drop-off dates; **Tour packages** asks for the destination, start and end dates and the number of travellers. Connect car and tour partners in **All connectors** (category `cars` or `tours`), the same way as any connector.
- **No partner switched on yet** for a category: the results page offers **Send my request on WhatsApp** instead (see below), so all these buttons are useful from day one.

Hotel partners are connected in **Admin → Hotel APIs**:

- **LiteAPI (ready-made):** opens its card in [Partner APIs](#partner-apis). See [LiteAPI hotels](#liteapi-hotels).
- **Sample hotel API (learn by example):** adds `examples/connectors/example-hotels-rest.json`, a fully filled-in hotel connector whose addresses are not a real partner. Replace them with your partner's values.
- **Any other hotel API (wizard):** **Open the wizard** (or **+ Connect a hotel API**) starts the connector wizard on a hotel template: category hotels, the usual search parameters (`{location}`, `{check_in}`, `{check_out}`, `{adults}`, `{rooms}`, `{currency}`, `{locale}`) and every hotel field ready to map (hotel name, total price, currency, price per night, stars, rating, reviews, address, city, photo, booking link). All the placeholder addresses and paths are examples: replace them using the partner's documentation, run **Test request** and click values to map them. REST, GraphQL and SOAP/XML, and every login method, work as for any connector ([Adding a new API](#adding-a-new-api-from-the-admin-panel-no-code-no-redeploy)).
- **Import a connector file:** a hotel connector exported from another GraceLink panel or prepared for you. Keys are never in these files.

The page lists your hotel APIs with health, calls, errors and an on/off switch, and says whether hotel search is live on the site. Every switched-on hotel API is searched at the same time and the results merged, like flights.

**Before any hotel API is on:** travellers can still search hotels. The results page then says online prices are coming soon and offers **Send my request on WhatsApp**, which opens WhatsApp to your contact number with the city, dates, adults and rooms filled in. The same happens for car rentals and tour packages (with the pick-up and drop-off dates, or the dates and travellers), and for any category searched while it has no partner switched on.

## LiteAPI hotels

> To sell LiteAPI rooms and flights on GraceLink's own checkout, use [LiteAPI as a booking supplier](#liteapi-as-a-booking-supplier) instead. This section is the referral version.

LiteAPI (by Nuitee) sells hotel rooms through a hosted white-label booking site and pays you a margin on each booking. The connector is ready to import: `examples/connectors/liteapi-hotels.json`.

1. In LiteAPI's dashboard, copy your **sandbox API key** (it starts with `sand_` or `sandbox_`), set up your **white-label site** (it needs a sandbox payment key), and set your **default margin** in the commission section.
2. **Admin → Partner APIs → LiteAPI → Connect**: enter the key and your white-label domain (for example `hotels.yourdomain.com`), then **Save and test**. A key starting with `sand_` or `sandbox_` sets the connection to sandbox by itself.
3. **Settings → Test & map**: run **Test request** with a hotel search. You should see hotel names, prices, stars and photos.
4. Switch LiteAPI on.
5. For live bookings: add a card in LiteAPI, then **Change key** with the production key (`prod_…`), which also sets the connection to live, and fund your LiteAPI wallet.

How it works:

- Search calls `POST https://api.liteapi.travel/v3.0/hotels/rates` with the key in `X-API-Key`. The body sends:
  - the destination as `iataCode`
  - the dates and the currency
  - `guestNationality` (the visitor's country, default GB)
  - `includeHotelData: true`
  - the guests per room (`{occupancies|raw}`, for example `[{"adults":2},{"adults":1}]`)
- LiteAPI returns prices in `data[]` and hotel details in `hotels[]`. The mapping takes the cheapest room of each hotel (`roomTypes[*].offerRetailRate..amount` with the `min` transform). It reads the name, stars, rating, address and photo from `hotels[]` by ID, for example `$$.hotels[?(@.id == {{hotelId}})].name`.
- **Book on LiteAPI hotels** sends the traveller to `https://<your-white-label>/hotels/<hotelId>`. The link carries the dates, guests (`occupancies`, base64), currency and language, plus `clientReference` and `customTags={"CLICK_ID":"<sub-ID>"}`. LiteAPI stores the tags on the booking, so each booking can be matched to its click.

Check in the sandbox before going live:

- **City codes:** whether `iataCode` accepts them (`LON`) or only airports. If not, change the body to `cityName` + `countryCode`, or to `latitude`/`longitude`/`radius`.
- **Guest nationality:** LiteAPI's docs disagree on whether `guestNationality` is required; the connector always sends it.
- **Prices:** you may not sell below LiteAPI's `suggestedSellingPrice` in public. The mapping shows `offerRetailRate`, the price on the white-label site.

Not automatic yet:

- **Bookings and commission:** LiteAPI's docs show no webhook, so they don't arrive as postbacks. You can list bookings in LiteAPI filtered by the `CLICK_ID` tag; a scheduled import is a possible next step.
- **Families** can use Custom rooms & children. The occupancies template variable includes the child ages in each room. A hotel connection whose request uses none of `{occupancies}`, `{children}` and `{passengers}` is skipped for searches with children, because its price would leave them out.

## Adding a new API from the admin panel (no code, no redeploy)

This walks through `examples/connectors/example-hotels-rest.json`, an **illustrative** hotel partner (`example-hotels.com` is not a real partner). Replace every URL, path and field with the values from your partner's documentation.

You can either **Import JSON** on the connectors page and adjust it, or build it in the wizard with **+ New connector**:

1. **Basics**: Name `Example Hotels`, category `hotels`, protocol `REST`, environment `sandbox`. Sandbox base URL `https://sandbox.example-hotels.com`, live base URL `https://api.example-hotels.com`. Add a global header `Accept-Language: {locale}`. Click **Create connector** (the connector must exist before secrets can be stored).
2. **Auth & secrets**: Add **API key**: in `header`, name `X-Api-Key`, secret `api_key`. Add **HMAC / signature**: mode `hash`, `sha256`, hex, header `X-Signature`, string to sign `{secret:api_key}{secret:api_secret}{timestamp}`. Type the values of `api_key` and `api_secret` and click **Save secret** for each. They are encrypted and from then on only shown as `••••last4`.
   OAuth2 client credentials (token URL, client ID and secret) are also available here; tokens are cached and refreshed automatically, including after a 401.
3. **Request**: `GET /v1/hotels/search` with query parameters `city={location}`, `checkin={check_in}`, `checkout={check_out}`, `adults={adults}`, `rooms={rooms}`, `currency={currency}`, `page={page}`, `page_size={page_size}`. Pagination: type `page`, page size 50, max pages 2. Variables can be copied from the chips, and filters such as `{depart_date|date:DD/MM/YYYY}` or `{currency|lower}` reformat values. For an async API, enable **polling** (search-ID path, poll path with `{search_id}`, interval, completion field). For GraphQL choose body type GraphQL and write the query document plus a variables template; for SOAP choose XML and write the envelope (values are XML-escaped automatically).
4. **Test & map**: set a sample search and click **Test request**. The raw (secret-masked) response appears on the left and the mapped offers on the right.
   - Click **use as results list** on the array of hotels → the results path becomes `$.data.hotels`.
   - Click ◎ next to a GraceLink field (for example *Total price*), then click the value in the response (`rate.total`). The path is filled in relative to the item and the wizard moves to the next unmapped field. The mapped table and the **Sample value** column update instantly as you edit.
   - Add transforms where needed: `upper` on currency, `number` on stars, `scale_5_to_10` on a 0–5 review score. Use `$$` to read a value outside the item (for example a currency given once per response). XML responses use XPath the same way (`//Hotel`, `Rate/@amount`).
5. **Deep link**: template `https://www.example-hotels.com/book/{deeplink}?aid={affiliate_id}&label={sub_id}&lang={locale}`, affiliate ID from your partner account, allowed hosts `example-hotels.com`. `{sub_id}` is required: it is the per-click ID that later matches commission to the click. The test shows a sample link.
6. **Limits & postback**: rate limit 60 per 60 s, timeout 6000 ms, 1 retry, cache 900 s, priority 50, currencies `SAR, GBP, USD`. Enable postbacks, set the parameter names the partner sends (`label`, `booking_id`, `booking_value`, `commission`, `currency`, `status`) and map their statuses (`booked→pending`, `stayed→confirmed`, `cancelled→cancelled`). Give the partner the postback URL shown here.
7. Click **Save new version**, then switch the connector **on** (on the connector page or the list). Hotel searches on the site now include it, with no deploy.

Later: every save is a new version (**Versions** tab: download any version or roll back), **Export** gives a JSON file you can import elsewhere, **Health check** runs the health endpoint (or a sample search), and **Logs** shows every request and response with secrets masked.

### Template variables

Search: `origin destination depart_date return_date adults children infants passengers cabin currency locale country rooms check_in check_out location trip_type one_way nights occupancies`
Runtime: `timestamp timestamp_ms nonce uuid page page_size offset cursor search_id marker affiliate_id request_method request_path request_body`, plus `{secret:name}` for stored secrets.
Deep links additionally: `deeplink provider_offer_id sub_id click_id price airline flight_number depart_at hotel_name title` and any extra affiliate parameter you define.
Guests per room: `{occupancies}` is JSON such as `[{"adults":2}]`. Insert it into a JSON body with `{occupancies|raw}` (the only variable `raw` accepts), or into a link with `{occupancies|base64|urlencode}`.
Mapping: `min` and `max` pick the lowest or highest of several values; `{{path}}` inside a `$$` path inserts a value from the current item, to look up related details by ID.

## Two-step login (authenticator app)

After the password, the admin asks for a 6-digit code from an app on the person's phone: Google Authenticator, Microsoft Authenticator, 1Password or any other app for time-based codes. Someone who finds out a password still cannot get in.

- **Set up:** **My account** at the bottom of the menu → **Set up**. Enter your password, scan the QR code and enter the first code. Then save the ten recovery codes: they are shown once, and each works for one login.
- **For everyone:** a super admin who uses it can switch on **Everyone must use an authenticator app** under **Users & audit**. Whoever has none sets it up at the next sign-in and can do nothing else before. It is off by default; until then, a reminder is shown.
- **New phone:** **My account** → **Move to a new phone**, with a code from the old phone or a recovery code.
- **Lost phone:** sign in with a recovery code (**Use a recovery code**). None left? A super admin opens **Users & audit** → **Reset authenticator app**. Make sure the request really comes from that person.
- **Nobody can get in any more:** on your own server, run `sudo deploy/server/two-step-off.sh name@example.com`. On Cloudflare, in `apps/api`:

```bash
npx wrangler d1 execute gracelink --remote --command "UPDATE users SET totp_enc=NULL, totp_on_at=NULL, totp_last_step=NULL, totp_pending=NULL, failed_logins=0, locked_until=NULL WHERE email='name@example.com'"
```

The phone's clock must be set automatically, or its codes do not match. Five wrong codes lock the account for 15 minutes.

## Security summary

- Admin: PBKDF2 password hashing, two-step login (RFC 6238 codes that work once, secret encrypted at rest, recovery codes stored only as keyed hashes; changing it asks for the password and a code again), `__Host-` session cookie (HttpOnly, Secure, SameSite=Strict, 8 h, 2 h idle), CSRF token header plus Origin check, login rate limiting and account lock-out, roles (super admin / manager / viewer), audit log of every change to connectors, secrets, content, settings and users.
- Secrets: AES-256-GCM at rest, bound to connector and secret name, write-only in the UI, masked in every log and test response.
- Universal connector: HTTPS only, standard ports, no credentials or IP literals in URLs, private/loopback/link-local/internal ranges blocked (also after DNS resolution and on every redirect), response size cap, timeouts, template and mapping validation, XML DOCTYPE/entity rejection, deep-link host allow-list.
- Public API: input validation (zod), per-IP rate limiting, request body limits, security headers and CSP.
- Payments: card details go straight to Stripe (its own page, or its frame on the checkout when LiteAPI takes the card) or, for tours, to Viator's own card form, and never reach GraceLink. The scripts of Viator's form may only load on the tour pages (`/tour/`, `/ar/tour/`). When LiteAPI takes the card, a booking only goes through if LiteAPI itself confirms that payment. The card is held first and charged only after the ticket is issued. Stripe webhooks are checked by signature (5-minute window) and each event is handled once. Every Stripe call that creates a payment page, charges, releases or refunds carries an idempotency key, so a retry cannot charge or refund twice.
- Bookings: prices are always re-checked with the supplier on the server; the browser never sets a price. Each status change is a compare-and-set, so two processes cannot both act on one booking. An unclear supplier outcome stops for a person rather than ordering twice. A cancellation quote is checked to belong to the booking's own airline order before it is confirmed.
- Customer data: passenger details encrypted (AES-256-GCM, bound to the booking), passport numbers masked for staff and erased after the retention period. Customers see a booking only with its reference and their email or the token kept in their browser, and failed lookups are rate-limited and look the same whether the reference exists or not.
- Accounting: amounts in whole pence (no rounding drift), each automatic journal entry posted once only, manual entries must balance, invoice numbers without gaps. CSV exports guard against spreadsheet formulas.
