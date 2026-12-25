/**
 * GraceLink normalized schema.
 *
 * Every provider (built-in adapter or admin-created connector) is normalized onto
 * these types. The frontend, merge/de-dupe logic, analytics and click tracking only
 * ever see NormalizedOffer objects.
 */

export const CATEGORIES = ['flights', 'hotels', 'cars', 'tours', 'insurance', 'esim', 'transfers', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export type Locale = 'en' | 'ar';

export type TripType = 'oneway' | 'round' | 'multi';
export type Cabin = 'economy' | 'premium' | 'business' | 'first';

export interface Leg {
  origin: string;
  destination: string;
  date: string; // YYYY-MM-DD
}

/** A validated traveler search. Field names map 1:1 to template variables (snake_case in templates). */
export interface SearchQuery {
  category: Category;
  tripType?: TripType;
  origin?: string; // IATA airport/city code (flights, transfers)
  destination?: string; // IATA code or free-text location (hotels/tours)
  departDate?: string; // YYYY-MM-DD (also hotel check-in)
  returnDate?: string; // YYYY-MM-DD (also hotel check-out)
  legs?: Leg[]; // multi-city
  adults: number;
  children: number;
  infants: number;
  childAges?: number[];
  infantAges?: number[];
  roomGuests?: { adults: number; children: number[] }[];
  rooms?: number;
  cabin?: Cabin;
  location?: string; // free-text city / place for non-flight categories
  currency: string; // ISO 4217
  locale: Locale;
  country?: string; // ISO 3166-1 alpha-2 of the traveler (from CF-IPCountry)
}

/**
 * Normalized offer. Common fields first, then category-specific optional fields.
 * Field names (snake_case) are what the visual mapper maps onto.
 */
export interface NormalizedOffer {
  id: string; // stable within a search: hash of provider + key fields
  category: Category;
  provider_id: string;
  provider_name: string;
  price: number; // total price in `currency`
  currency: string;
  /** price converted into the traveler's selected currency (set by the orchestrator) */
  display_price?: number;
  display_currency?: string;
  title?: string;
  subtitle?: string;
  image?: string;
  rating?: number; // guest/review score normalized 0-10
  reviews?: number;
  deeplink?: string; // raw provider link/path; the affiliate URL is built only at click time
  provider_offer_id?: string;
  /**
   * Set when GraceLink's own team can issue this booking (requested over WhatsApp, no partner redirect).
   * "team": found at a booking supplier, but it cannot be paid on the site now (online booking is off).
   */
  own_booking?: { kind: 'own_fare' | 'rule' | 'team'; note?: string; refundable?: boolean; /** hotels: cancelling is free until then (ISO time) */ free_cancel_until?: string };
  baggage?: string;
  /**
   * Set when GraceLink sells this offer itself (ticket issued through a booking supplier such as
   * Duffel and paid on gracelinktravel.com). `price` is then GraceLink's selling price.
   */
  direct?: import('./booking/types').DirectOfferPublic;
  /** server-only supplier cost and ids; removed before any response leaves the backend */
  _supplier?: import('./booking/types').DirectOfferPrivate;
  /** other providers selling the same item (after de-duplication) */
  alternatives?: { provider_id: string; provider_name: string; price: number; currency: string; offer_id: string; direct?: boolean }[];

  // flights
  airline?: string; // IATA carrier code
  airline_name?: string;
  flight_number?: string;
  origin?: string;
  destination?: string;
  depart_at?: string; // ISO 8601 local time
  arrive_at?: string;
  duration?: number; // minutes, outbound
  stops?: number;
  stop_airports?: string; // codes, e.g. "IST" or "IST, DOH"
  operated_by?: string; // who really flies, when it is not the airline above
  /** the airline of the way back, when it is another one */
  return_airline?: string;
  return_airline_name?: string;
  return_flight_number?: string;
  return_depart_at?: string;
  return_arrive_at?: string;
  return_duration?: number;
  return_stops?: number;
  return_stop_airports?: string;
  return_operated_by?: string;
  cabin?: string;

  // hotels
  hotel_name?: string;
  stars?: number; // 0-5
  address?: string;
  city?: string;
  lat?: number;
  lng?: number;
  check_in?: string;
  check_out?: string;
  price_per_night?: number;
  room_name?: string;
  board?: string; // e.g. "Room Only", "Breakfast included"
  rooms?: number;
  guests?: number;
  /** taxes and fees the guest pays at the hotel, on top of `price` */
  pay_at_hotel?: { description: string; amount: number; currency: string }[];

  // other categories
  /** what `price` means: "from" (a starting price) or "from_person" (a starting price for one person); empty: the total */
  price_basis?: string;
  location?: string;
  duration_text?: string;
  /** minutes: the longest it can take, when `duration` is only the shortest */
  duration_max?: number;
}

/** Field metadata used by the admin visual mapper and validation. */
export interface FieldMeta {
  key: keyof NormalizedOffer;
  type: 'number' | 'string' | 'datetime' | 'integer' | 'url';
  label: string;
  categories: Category[] | 'all';
  required?: boolean;
}

const ALL = 'all' as const;
export const NORMALIZED_FIELDS: FieldMeta[] = [
  { key: 'price', type: 'number', label: 'Total price', categories: ALL, required: true },
  { key: 'currency', type: 'string', label: 'Currency (ISO 4217)', categories: ALL },
  { key: 'deeplink', type: 'string', label: 'Deep link / booking path', categories: ALL },
  { key: 'provider_offer_id', type: 'string', label: 'Provider offer ID', categories: ALL },
  { key: 'title', type: 'string', label: 'Title', categories: ALL },
  { key: 'subtitle', type: 'string', label: 'Subtitle', categories: ALL },
  { key: 'image', type: 'url', label: 'Image URL', categories: ALL },
  { key: 'rating', type: 'number', label: 'Rating (0-10)', categories: ALL },
  { key: 'reviews', type: 'integer', label: 'Review count', categories: ALL },
  { key: 'airline', type: 'string', label: 'Airline code', categories: ['flights'] },
  { key: 'airline_name', type: 'string', label: 'Airline name', categories: ['flights'] },
  { key: 'flight_number', type: 'string', label: 'Flight number', categories: ['flights'] },
  { key: 'origin', type: 'string', label: 'Origin', categories: ['flights', 'transfers'] },
  { key: 'destination', type: 'string', label: 'Destination', categories: ['flights', 'transfers'] },
  { key: 'depart_at', type: 'datetime', label: 'Departure time', categories: ['flights', 'transfers'] },
  { key: 'arrive_at', type: 'datetime', label: 'Arrival time', categories: ['flights', 'transfers'] },
  { key: 'duration', type: 'integer', label: 'Duration (minutes)', categories: ['flights', 'transfers', 'tours'] },
  { key: 'stops', type: 'integer', label: 'Stops', categories: ['flights'] },
  { key: 'stop_airports', type: 'string', label: 'Stop airports (codes)', categories: ['flights'] },
  { key: 'operated_by', type: 'string', label: 'Operated by (if another airline)', categories: ['flights'] },
  { key: 'return_airline', type: 'string', label: 'Return airline code (if another)', categories: ['flights'] },
  { key: 'return_airline_name', type: 'string', label: 'Return airline name (if another)', categories: ['flights'] },
  { key: 'return_flight_number', type: 'string', label: 'Return flight number', categories: ['flights'] },
  { key: 'return_depart_at', type: 'datetime', label: 'Return departure', categories: ['flights'] },
  { key: 'return_arrive_at', type: 'datetime', label: 'Return arrival', categories: ['flights'] },
  { key: 'return_duration', type: 'integer', label: 'Return duration (min)', categories: ['flights'] },
  { key: 'return_stops', type: 'integer', label: 'Return stops', categories: ['flights'] },
  { key: 'return_stop_airports', type: 'string', label: 'Return stop airports (codes)', categories: ['flights'] },
  { key: 'return_operated_by', type: 'string', label: 'Return operated by (if another airline)', categories: ['flights'] },
  { key: 'cabin', type: 'string', label: 'Cabin', categories: ['flights'] },
  { key: 'hotel_name', type: 'string', label: 'Hotel name', categories: ['hotels'] },
  { key: 'stars', type: 'number', label: 'Star rating (0-5)', categories: ['hotels'] },
  { key: 'address', type: 'string', label: 'Address', categories: ['hotels', 'tours', 'cars'] },
  { key: 'city', type: 'string', label: 'City', categories: ['hotels', 'tours', 'cars'] },
  { key: 'lat', type: 'number', label: 'Latitude', categories: ['hotels', 'tours'] },
  { key: 'lng', type: 'number', label: 'Longitude', categories: ['hotels', 'tours'] },
  { key: 'check_in', type: 'string', label: 'Check-in', categories: ['hotels'] },
  { key: 'check_out', type: 'string', label: 'Check-out', categories: ['hotels'] },
  { key: 'price_per_night', type: 'number', label: 'Price per night', categories: ['hotels'] },
  { key: 'location', type: 'string', label: 'Location', categories: ['cars', 'tours', 'insurance', 'esim', 'transfers', 'other'] },
  { key: 'duration_text', type: 'string', label: 'Duration / validity text', categories: ['tours', 'insurance', 'esim', 'other'] },
  { key: 'duration_max', type: 'integer', label: 'Longest duration (minutes)', categories: ['tours'] },
  { key: 'price_basis', type: 'string', label: 'Price is: from / from_person (empty = total)', categories: ['cars', 'tours', 'insurance', 'esim', 'transfers', 'other'] },
];

export interface ProviderStatus {
  provider_id: string;
  provider_name: string;
  /** "searching" only in early results */
  status: 'ok' | 'searching' | 'error' | 'timeout' | 'skipped' | 'rate_limited' | 'cached';
  ms: number;
  count: number;
  error?: string;
}

export interface SearchResponse {
  search_id: string;
  query: SearchQuery;
  offers: NormalizedOffer[];
  providers: ProviderStatus[];
  currency: string;
  cached: boolean;
  /** for multi-city: offers grouped by leg index */
  legs?: { leg: Leg; offers: NormalizedOffer[] }[];
  /** flights: how the airlines in the offers look (by airline code) and the city of each airport in them (by airport code) */
  airlines?: Record<string, import('./airlines').AirlineLook>;
  cities?: Record<string, string>;
}
