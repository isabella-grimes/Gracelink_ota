# Phase 2 booking checks

Use an isolated staging deployment, disposable test travellers and a test mailbox. Keep live selling disabled. Record results against the tested commit, environment and date. Store redacted evidence privately. Do not attach keys, card details, identity documents, customer data or raw supplier logs to GitHub.

## Run the checks

1. On Node 22.13+ or 24 run `npm ci`, `npm test`, `npm run typecheck` and `npm run build:web`. The test suite uses simulated supplier and payment responses.
2. Inject sandbox credentials into the process environment from the staging secret store. The command uses an isolated in-memory database. It cannot read the deployed admin settings.
3. Run `npm run sandbox:check`. The default checks make no supplier orders or Stripe payments. The command exits with a nonzero status for missing credentials, unverified mode, request failure or empty inventory. Verify availability with a supplier-supported route and date if inventory is empty.
4. To exercise Stripe test payments explicitly, use `npm run sandbox:check -- --stripe-payment`. This creates a £1 test authorization using Stripe's test payment method, captures it and requests a full refund. Check the test dashboard before repeating an interrupted run. Each new invocation uses a new reference. This check runs independently of the supplier checks. It does not exercise the site's Checkout or webhook handling.

| Environment variable | Expected check |
| --- | --- |
| DUFFEL_TEST_TOKEN | Test token, health, LHR to JFK flight offers in test mode |
| LITEAPI_SANDBOX_KEY | Sandbox key, flights and a three-night Dubai hotel search |
| VIATOR_SANDBOX_KEY | Sandbox host, search and booking access checks, London tours |
| STRIPE_TEST_KEY | Test secret or restricted test key with balance read access. The optional exercise also needs payment and refund permissions. |

## Verify end to end on staging

| Area | Evidence required before sign-off |
| --- | --- |
| Duffel | Reprice a refundable family itinerary. Verify order, reference and ticket numbers in the supplier dashboard. Check that an unissued ticket is handled separately. Compare the cancellation quote with the completed refund and supplier balance. |
| LiteAPI | Confirm flight and hotel permissions and payment model. Reprice with a child, test two rooms, confirm each lead guest and compare booking totals with the supplier. Verify the airline reference separately from ticket issuance. Cancel a refundable booking and reconcile the final amounts. |
| Viator | Verify partner approval and certification independently. Test availability, required questions, hold, hosted payment, confirmation, voucher and cancellation in the sandbox. |
| Stripe Checkout | Verify signed webhooks, a declined payment, successful capture after booking, a released authorization after supplier refusal and a refund. Replay an event and check for duplicate orders or ledger entries. |
| Operations | Match the invoice, credit note, payment, supplier charge and accounting entries. Test an unknown supplier outcome and verify manual review before retrying. |

## Family searches

Flight requests include `childAges` (2–11) and `infantAges` (0–1) in passenger order, one entry per traveller in each category. Enter ages on first departure. Infants must remain under two throughout the trip. Ages 12–17 currently use the adult category. Verify carrier rules before accepting those fares. Multi-city searches still price each leg separately.

For hotels select **Custom rooms & children**. Use ages at check-in (0–17). For example, send `"roomGuests":[{"adults":2,"children":[]},{"adults":1,"children":[5]}]` with three adults, two rooms, one child and zero separate infants. The site allows up to three rooms. Older links with child counts and missing ages require a fresh search. Validate the selected ages and room counts against supplier results.

## Display currencies

First review the manual rates in **Settings**. They are units per US dollar and serve as the fallback. **Automatic display rates** is off by default. Saving with the option enabled or running scheduled maintenance refreshes [Frankfurter](https://frankfurter.dev/) when due. Check the last successful update and rates in Settings. Complete snapshots refresh after 12 hours, expire after 72 hours and require publication dates within seven days. A missing currency or stale feed reverts to manual rates when no usable snapshot remains. Disable the option to return to manual rates immediately. Payment stays in the quoted currency.

## Release decision

Keep supplier access, payment permissions, applicable licensing and consumer protection review, tax treatment and refund support as separate sign-offs. Obtain explicit approval for the itinerary, amount, cancellation cost and responsible operator before any controlled live booking. Stop new sales if ticketing or financial reconciliation fails and resolve open orders before retrying.
