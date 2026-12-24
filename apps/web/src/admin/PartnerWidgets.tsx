/** Content → Official partners: the widgets and banners that pass by under the search box on the home page. */
import { useState } from 'preact/hooks';
import { CARD_WIDTHS, readPartnerCode } from '@gracelink/core/partner-widgets';
import { Area, Badge, Field, Select, Text, Toggle } from './ui';

const KIND = { widget: 'Widget', whitelabel: 'White Label', banner: 'Banner' } as const;
const WIDTHS: [string, string][] = [['small', 'Small (logos, banners)'], ['medium', 'Medium (most widgets)'], ['large', 'Large (search forms, White Label)']];

export default function PartnerWidgets({ value, onChange }: { value: any[]; onChange: (v: any[]) => void }) {
  const [preview, setPreview] = useState('');
  const set = (i: number, patch: object) => onChange(value.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  const move = (i: number, d: number) => { const n = value.slice(); const [x] = n.splice(i, 1); n.splice(i + d, 0, x); onChange(n); };
  return (
    <div class="stack">
      <ol class="small muted">
        <li>In Travelpayouts, open the brand you joined, then <strong>Tools</strong>: choose a widget or a banner and copy its code. It already carries your Partner ID, so bookings count for you.</li>
        <li>Press <strong>Add a partner</strong> here, paste the whole code and give it the partner's name.</li>
        <li>Press <strong>Save</strong>, then <strong>Rebuild site</strong>.</li>
      </ol>
      {!value.length && <p class="muted">No partners yet. The section stays hidden on the home page until you add one.</p>}
      {value.map((w, i) => {
        const code = w.code ?? w.scriptUrl ?? '';
        const read = code.trim() ? readPartnerCode(code) : null;
        const ok = read && !('error' in read) ? read : null;
        return (
          <div class="sub-card stack" key={w.id}>
            <div class="row between">
              <span class="row"><strong>{w.title || `Partner ${i + 1}`}</strong> {ok ? <Badge tone="ok">{KIND[ok.kind]}</Badge> : read ? <Badge tone="bad">Code not usable</Badge> : <Badge tone="warn">Paste the code</Badge>}</span>
              <span class="row">
                <Toggle checked={w.active !== false} onChange={(active) => set(i, { active })} label="Show" />
                <button class="b ghost sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                <button class="b ghost sm" disabled={i === value.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                <button class="b ghost sm danger" onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</button>
              </span>
            </div>
            <div class="grid g2">
              <Field label="Partner's name" hint="Shown above the widget."><Text value={w.title} onInput={(title) => set(i, { title })} /></Field>
              <Field label="Width"><Select value={w.width || 'medium'} options={WIDTHS} onChange={(width) => set(i, { width })} /></Field>
              <Field label="Code from Travelpayouts" wide hint={read && 'error' in read ? <span class="error-text">{read.error}</span> : 'The whole code, starting with <script or <a.'}><Area rows={3} value={code} onInput={(x) => set(i, { code: x, scriptUrl: undefined })} /></Field>
            </div>
            {ok && (
              <div>
                <button class="b ghost sm" onClick={() => setPreview(preview === w.id ? '' : w.id)}>{preview === w.id ? 'Close preview' : 'Preview'}</button>
                {preview === w.id && (ok.kind === 'banner'
                  ? <p><img src={ok.image} alt="" style={{ maxWidth: '100%', maxHeight: '260px' }} /><br /><span class="small muted">Opens {new URL(ok.link).hostname}</span></p>
                  : <iframe title={`Preview: ${w.title || 'partner'}`} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms" src={`/partner-widget/#${encodeURIComponent(ok.script)}`} style={{ display: 'block', width: `min(100%, ${CARD_WIDTHS[(w.width || 'medium') as keyof typeof CARD_WIDTHS]}px)`, height: '420px', marginTop: '.6rem', border: '1px solid var(--line)', borderRadius: '8px', background: '#fff' }} />)}
              </div>
            )}
          </div>
        );
      })}
      <div><button class="b" disabled={value.length >= 20} onClick={() => onChange([...value, { id: 'w' + Date.now().toString(36), title: '', code: '', width: 'medium', active: true }])}>+ Add a partner</button></div>
      <p class="small muted">Every widget runs in its own protected frame, so a partner's script cannot reach your site, your visitors' data here or this panel. Clicks and earnings are counted in your Travelpayouts account.</p>
    </div>
  );
}
