/**
 * The partners offered on the Partner APIs page. Facts here come from each partner's own documentation
 * (checked December 2026). Commission rates are never listed: each partner shows them in your account.
 *
 * To add a ready-made partner: put its connector file in examples/connectors (a test checks every file
 * there) and add an entry with `file` and the few fields the admin has to fill in.
 */
import liteapi from '../../../../examples/connectors/liteapi-hotels.json';
import viator from '../../../../examples/connectors/viator-tours.json';
import getyourguide from '../../../../examples/connectors/getyourguide-tours.json';

export interface ConnectField {
  key: string;
  label: string;
  hint: string;
  kind: 'secret' | 'text' | 'host' | 'environment';
}

export interface Partner {
  key: string;
  name: string;
  categories: string[];
  /** ready: connect here with a key. approval: they must accept you first, then the connection is built. */
  status: 'ready' | 'approval';
  about: string;
  access: string;
  notes?: string[];
  links: [label: string, url: string][];
  /** ready partners: the fields to fill in */
  fields?: ConnectField[];
  /** the connector file to create */
  file?: any;
  /** puts the filled-in fields into the connector's definition (the ready-made one, or the saved one with its edits) */
  apply?: (definition: any, values: Record<string, string>) => any;
  /** reads the fields that are not secret back from a saved connector */
  current?: (definition: any) => Record<string, string>;
  /** host that recognises an already added connector of this partner */
  host?: string;
}

/** stands for the white-label domain in the ready-made LiteAPI connector */
export const SAMPLE_HOST = 'whitelabel.example.com';

const environment: ConnectField = { key: 'environment', label: 'Environment', hint: 'Live shows real prices. Use Test only with a test key.', kind: 'environment' };
const readEnvironment = (d: any) => ({ environment: d.environment });
const setEnvironment = (d: any, v: Record<string, string>) => ({ ...d, environment: v.environment === 'sandbox' ? 'sandbox' : 'live' });

export const PARTNERS: Partner[] = [
  {
    key: 'liteapi', name: 'LiteAPI', categories: ['hotels'], status: 'ready', file: liteapi, host: 'api.liteapi.travel',
    about: 'Live hotel rates (by Nuitee). Travellers book on your own LiteAPI white-label site.',
    access: 'Sign up and create a key yourself. Test keys (starting with sand_) work straight away.',
    fields: [
      { key: 'api_key', label: 'API key', hint: 'A test key starts with sand_; GraceLink then marks the connection as Test by itself.', kind: 'secret' },
      { key: 'host', label: 'White-label domain', hint: 'The address of your LiteAPI booking site, e.g. hotels.yourdomain.com. "Book" opens this site.', kind: 'host' },
    ],
    apply: (d, v) => {
      const old = d.deeplink.allowedHosts[0] || SAMPLE_HOST;
      const swap = (s: string) => s.split(old).join(v.host);
      return { ...d, description: d.description?.split(' Before switching on:')[0], environment: /^sand(box)?_/i.test(v.api_key) ? 'sandbox' : 'live', deeplink: { ...d.deeplink, template: swap(d.deeplink.template), allowedHosts: d.deeplink.allowedHosts.length ? d.deeplink.allowedHosts.map(swap) : [v.host] } };
    },
    current: (d) => { const host = d.deeplink.allowedHosts[0]; return { host: !host || host === SAMPLE_HOST ? '' : host }; },
    links: [['Get a key', 'https://dashboard.liteapi.travel/'], ['Documentation', 'https://docs.liteapi.travel/']],
  },
  {
    key: 'viator', name: 'Viator', categories: ['tours'], status: 'ready', file: viator, host: 'api.viator.com',
    about: 'Tours, activities and attraction tickets (a Tripadvisor company). Travellers book on viator.com.',
    access: 'Basic Access comes with a normal affiliate account, without approval: Tools → Affiliate API, then confirm your email.',
    notes: ['Viator only pays for its links left unchanged, so bookings show in your Viator account (campaign "gracelink"), not matched to single clicks here.', 'Affiliate accounts get no Arabic texts: titles are in English.', 'With Viator\'s "Full Access + Booking Affiliate", customers can book on your own site instead: set that up under Booking suppliers → Viator.'],
    fields: [{ key: 'api_key', label: 'API key', hint: 'Viator partner account → Tools → Affiliate API.', kind: 'secret' }, environment],
    apply: setEnvironment, current: readEnvironment,
    links: [['Get an account', 'https://partnerresources.viator.com/travel-commerce/affiliate/'], ['Documentation', 'https://docs.viator.com/partner-api/technical/']],
  },
  {
    key: 'getyourguide', name: 'GetYourGuide', categories: ['tours'], status: 'ready', file: getyourguide, host: 'api.getyourguide.com',
    about: 'Tours, activities and tickets, in English and Arabic. Travellers book on getyourguide.com.',
    access: 'Needs an API access token from GetYourGuide. Joining the partner programme may not be enough: ask them for API access.',
    notes: ['Photos stay off until GetYourGuide tells you which picture format to use.', 'Bookings show in your GetYourGuide account, not matched to single clicks here.'],
    fields: [{ key: 'access_token', label: 'API access token', hint: 'From GetYourGuide\'s partner team.', kind: 'secret' }, environment],
    apply: setEnvironment, current: readEnvironment,
    links: [['Partner programme', 'https://partner.getyourguide.com/'], ['Documentation', 'https://code.getyourguide.com/partner-api-spec/']],
  },
  {
    key: 'skyscanner', name: 'Skyscanner', categories: ['flights', 'hotels', 'cars'], status: 'approval',
    about: 'Live flight, hotel and car hire prices from many airlines and agencies.',
    access: 'Apply first: their partnerships team reviews every request and gives the key.',
    notes: ['Its flight answers are split over several linked lists, which the no-code wizard cannot join yet. It needs a built-in connection, to be made once you are accepted.'],
    links: [['Apply', 'https://www.partners.skyscanner.net/'], ['Documentation', 'https://developers.skyscanner.net/docs/getting-started/authentication']],
  },
  {
    key: 'booking', name: 'Booking.com', categories: ['hotels', 'cars'], status: 'approval',
    about: 'Hotels and other stays. Travellers book on booking.com.',
    access: 'Needs an affiliate partner account with access to the Demand API (key and affiliate ID).',
    notes: ['Its search answers carry no hotel names or photos: those need a second request, which the no-code wizard cannot make yet. It needs a built-in connection, to be made once you have access.'],
    links: [['Affiliate programme', 'https://www.booking.com/affiliate-program/v2/index.html'], ['Documentation', 'https://developers.booking.com/demand/docs']],
  },
  {
    key: 'agoda', name: 'Agoda', categories: ['hotels'], status: 'approval',
    about: 'Hotels, strong in Asia. Travellers book on agoda.com.',
    access: 'Needs a partner account; your account manager gives the site ID, key and secure (HTTPS) address.',
    notes: ['It searches by Agoda\'s own city numbers, so their city list has to be loaded first.'],
    links: [['Partner programme', 'https://partners.agoda.com/']],
  },
  {
    key: 'kiwi', name: 'Kiwi.com', categories: ['flights'], status: 'approval',
    about: 'Flights, including combinations of airlines that do not work together.',
    access: 'API access is on request. We could not confirm the current conditions: ask Kiwi.com.',
    links: [['Partner site', 'https://tequila.kiwi.com/']],
  },
];
