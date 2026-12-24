/** How the partners section is stored (content key `widgets`). Kept apart from partner-widgets.ts, which also runs in the browser. */
import * as z from 'zod';
import { readPartnerCode } from './partner-widgets';

export const PartnerWidgetSchema = z.preprocess(
  // entries saved before this section existed held only the script's address
  (v: any) => (v && typeof v === 'object' && !v.code && typeof v.scriptUrl === 'string' ? { ...v, code: v.scriptUrl } : v),
  z.object({
    id: z.string().max(40),
    title: z.string().max(100).default(''),
    code: z.string().max(5000).superRefine((c, ctx) => { const r = readPartnerCode(c); if ('error' in r) ctx.addIssue({ code: 'custom', message: r.error }); }),
    width: z.enum(['small', 'medium', 'large']).default('medium'),
    active: z.boolean().default(true),
  }),
);
export const PartnerWidgetsSchema = z.array(PartnerWidgetSchema).max(20);
export type PartnerWidget = z.infer<typeof PartnerWidgetSchema>;
