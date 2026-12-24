/** What a visa is for, with the names shown. Apart from global-visa.ts, so that a browser does without that file's checks. */
export const VISA_PURPOSES = ['tourist', 'business', 'family', 'transit', 'umrah', 'study', 'other'] as const;
export type VisaPurpose = (typeof VISA_PURPOSES)[number];

export const PURPOSE_NAMES: Record<VisaPurpose, { en: string; ar: string }> = {
  tourist: { en: 'Tourism', ar: 'سياحة' }, business: { en: 'Business', ar: 'أعمال' }, family: { en: 'Visiting family or friends', ar: 'زيارة الأهل أو الأصدقاء' },
  transit: { en: 'Transit', ar: 'عبور' }, umrah: { en: 'Umrah', ar: 'عمرة' }, study: { en: 'Study', ar: 'دراسة' }, other: { en: 'Something else', ar: 'غرض آخر' },
};
