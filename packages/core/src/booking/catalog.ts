/**
 * Booking suppliers shown in Admin → Suppliers. Duffel, LiteAPI and Viator have built-in adapters; the
 * others need a commercial agreement first, and their API details come with that agreement, so
 * no endpoints are assumed here. CONFIGURATION POINT: add an adapter once access is granted.
 */
export interface SupplierInfo {
  id: string;
  /** built-in adapters that belong to this supplier (default: one with the same id) */
  builtins?: string[];
  name: string;
  status: 'built_in' | 'contract_required';
  products: string;
  summary: string;
  needs: string[];
  docs: string;
}

export const SUPPLIER_CATALOG: SupplierInfo[] = [
  {
    id: 'duffel', name: 'Duffel', status: 'built_in', products: 'Flights (NDC, GDS and low-cost airlines)',
    summary: 'Self-serve sign-up with a test mode straight away. GraceLink searches, re-prices, books and cancels through Duffel; tickets are paid from your Duffel balance after the customer pays you by card.',
    needs: ['An access token (Duffel dashboard → Developers → Access tokens). A token starting "duffel_test_" books test flights only.', 'For live bookings: a live token and enough money in your Duffel balance.'],
    docs: 'https://duffel.com/docs/api',
  },
  {
    id: 'liteapi', builtins: ['liteapi_flights', 'liteapi_hotels'], name: 'LiteAPI (Nuitee)', status: 'built_in', products: 'Flights and hotels',
    summary: 'Self-serve sign-up with a free sandbox. GraceLink searches, re-prices, books and cancels through LiteAPI; the customer pays you by card, and LiteAPI charges the card saved in your LiteAPI account (or your credit line).',
    needs: [
      'An API key from the LiteAPI dashboard. A key starting "sand_" or "sandbox_" is the sandbox: nothing is booked or charged. The same key works for flights and hotels.',
      'For live bookings: a "prod_" key and a payment card saved in the LiteAPI dashboard (Billing), or a signed credit line.',
      'For live flights: flights activated on your LiteAPI account.',
    ],
    docs: 'https://docs.nuitee.com',
  },
  {
    id: 'viator', name: 'Viator', status: 'built_in', products: 'Tours and activities',
    summary: 'Travellers choose the date, answer the operator\'s questions and pay on your site. Viator takes the card in its own form, sends the ticket and handles refunds; you earn the commission.',
    needs: [
      'A Viator partner account with "Full Access + Booking Affiliate" access. Viator reviews each partner before it gives this access; Basic Access can only link to viator.com (Partner APIs).',
      'The sandbox key first. Viator then checks your site (certification) before the live key may be used.',
      'A yearly PCI self-assessment (SAQ A) sent to Viator, because its card form sits on your page.',
    ],
    docs: 'https://docs.viator.com/partner-api/technical/',
  },
  {
    id: 'amadeus', name: 'Amadeus (Enterprise)', status: 'contract_required', products: 'Flights, hotels, cars',
    summary: 'Amadeus closed its Self-Service APIs portal in July 2026. Booking needs an Amadeus Enterprise agreement; Amadeus then provides the API access, endpoints and office ID.',
    needs: ['Amadeus Enterprise agreement', 'Office ID and API credentials from Amadeus', 'Ticketing arrangement (consolidator or IATA accreditation)'],
    docs: 'https://developers.amadeus.com',
  },
  {
    id: 'sabre', name: 'Sabre', status: 'contract_required', products: 'Flights, hotels, cars',
    summary: 'Sabre APIs are available to agencies with a Sabre agreement; Sabre provides the credentials and environment details.',
    needs: ['Sabre agency agreement', 'Pseudo City Code (PCC) and API credentials from Sabre', 'Ticketing arrangement (consolidator or IATA accreditation)'],
    docs: 'https://developer.sabre.com',
  },
];
