import { Field } from './ui';

/** One field for the 6-digit code; phones offer the code from the app by themselves. */
export function CodeField(p: { value: string; onInput: (v: string) => void; recovery?: boolean; focus?: boolean; label?: string }) {
  return (
    <Field label={p.label || (p.recovery ? 'Recovery code' : 'Code from your app')}>
      <input class="code-in mono" value={p.value} autocomplete="one-time-code" inputMode={p.recovery ? 'text' : 'numeric'} maxLength={p.recovery ? 12 : 7} placeholder={p.recovery ? 'XXXXX-XXXXX' : '000000'}
        spellcheck={false} autocapitalize="characters" ref={(el) => { if (el && p.focus && !el.dataset.f) { el.dataset.f = '1'; el.focus(); } }} onInput={(e) => p.onInput((e.target as HTMLInputElement).value)} />
    </Field>
  );
}
