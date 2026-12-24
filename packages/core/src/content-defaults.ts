import { DEFAULT_VISA_SERVICES } from './visa';
/** Default CMS content (used until an admin saves their own, and as the build-time fallback for the site). */
export const CONTENT_KEYS = ['banners', 'deals', 'popular_routes', 'landing_pages', 'destinations', 'contacts', 'translations', 'widgets', 'seo', 'own_booking', 'own_fares', 'visa_setup'] as const;
/** admin-only content: never served by the public /api/content endpoint or baked into the site */
export const PRIVATE_CONTENT_KEYS = ['own_booking', 'own_fares', 'visa_setup'] as const;
export type ContentKey = (typeof CONTENT_KEYS)[number];

export type Localized = { en: string; ar: string };

export const DEFAULT_CONTENT: Record<ContentKey, any> = {
  contacts: {
    brand: 'GraceLink Travel & Tourism',
    offices: [
      { id: 'uk', name: { en: 'United Kingdom', ar: 'المملكة المتحدة' }, company: 'Grace Link Travel & Tourism Company Ltd.', phones: ['+44 7350 490078', '+44 7454 985950'], email: '', address: '' },
      { id: 'sa', name: { en: 'Saudi Arabia', ar: 'المملكة العربية السعودية' }, company: 'GraceLink Travel & Tourism', phones: ['+966 53 665 2276', '+966 55 043 0050', '+966 55 563 0681'], email: '', address: '' },
    ],
    whatsapp: '+966536652276',
  },
  banners: [
    { id: 'hero', title: { en: 'The world, beautifully compared.', ar: 'العالم، بمقارنة أجمل.' }, subtitle: { en: 'Compare flights, hotels and more from trusted travel partners, then book directly with the one you choose.', ar: 'قارن الرحلات والفنادق والمزيد من شركاء سفر موثوقين، ثم احجز مباشرة مع من تختار.' }, image: '', link: '', active: true },
  ],
  deals: [
    { id: 'd1', origin: 'RUH', destination: 'IST', title: { en: 'Istanbul escapes', ar: 'رحلات إلى إسطنبول' }, fromPrice: null, currency: 'SAR', image: '', active: true },
    { id: 'd2', origin: 'JED', destination: 'CAI', title: { en: 'Cairo long weekend', ar: 'عطلة نهاية أسبوع في القاهرة' }, fromPrice: null, currency: 'SAR', image: '', active: true },
    { id: 'd3', origin: 'LHR', destination: 'JED', title: { en: 'London to Jeddah for Umrah', ar: 'من لندن إلى جدة للعمرة' }, fromPrice: null, currency: 'GBP', image: '', active: true },
  ],
  popular_routes: [
    { origin: 'RUH', destination: 'LHR' }, { origin: 'JED', destination: 'LHR' }, { origin: 'RUH', destination: 'DXB' },
    { origin: 'JED', destination: 'CAI' }, { origin: 'RUH', destination: 'IST' }, { origin: 'DMM', destination: 'DXB' },
    { origin: 'LHR', destination: 'JED' }, { origin: 'LHR', destination: 'MED' }, { origin: 'RUH', destination: 'KUL' },
  ],
  landing_pages: [],
  destinations: [
    { code: 'LON', name: { en: 'London', ar: 'لندن' }, country: 'GB', intro: { en: 'Royal parks, world-class museums and West End nights.', ar: 'حدائق ملكية ومتاحف عالمية وأمسيات مسرحية.' } },
    { code: 'IST', name: { en: 'Istanbul', ar: 'إسطنبول' }, country: 'TR', intro: { en: 'Where two continents meet over the Bosphorus.', ar: 'حيث تلتقي قارتان على ضفاف البوسفور.' } },
    { code: 'DXB', name: { en: 'Dubai', ar: 'دبي' }, country: 'AE', intro: { en: 'Skyline, souqs and desert evenings.', ar: 'ناطحات سحاب وأسواق وأمسيات صحراوية.' } },
    { code: 'JED', name: { en: 'Jeddah', ar: 'جدة' }, country: 'SA', intro: { en: 'Gateway to Makkah and the Red Sea coast.', ar: 'بوابة مكة المكرمة وساحل البحر الأحمر.' } },
    { code: 'CAI', name: { en: 'Cairo', ar: 'القاهرة' }, country: 'EG', intro: { en: 'Pyramids, the Nile and a thousand minarets.', ar: 'الأهرامات والنيل ومدينة الألف مئذنة.' } },
    { code: 'KUL', name: { en: 'Kuala Lumpur', ar: 'كوالالمبور' }, country: 'MY', intro: { en: 'Towers, street food and rainforest day trips.', ar: 'أبراج ومأكولات شعبية ورحلات إلى الغابات.' } },
  ],
  translations: { en: {}, ar: {} },
  /** the home page's "Our official partners" (see partner-widgets.ts) */
  widgets: [],
  seo: { siteName: 'GraceLink Travel', defaultTitle: { en: 'GraceLink Travel — compare flights, hotels & more', ar: 'جريس لينك للسفر — قارن الرحلات والفنادق والمزيد' }, defaultDescription: { en: 'Compare flight and hotel prices from many travel partners and book directly with them. Powered by GraceLink Travel.', ar: 'قارن أسعار الرحلات والفنادق من شركاء سفر متعددين واحجز مباشرة معهم.' } },
  // GraceLink's own bookings (WhatsApp hand-off), off until switched on in Admin → GraceLink fares
  own_booking: { enabled: false, whatsapp: '', rules: [] },
  own_fares: [],
  visa_setup: { enabled: false, whatsapp: '', officialCheckUrl: 'https://vv.muqeem.sa/', services: DEFAULT_VISA_SERVICES },
};

