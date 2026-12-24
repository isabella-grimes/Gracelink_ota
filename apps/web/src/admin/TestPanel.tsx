/** "Test request" result: raw (masked) exchange and response tree next to the mapped offers. */
import { useState } from 'preact/hooks';
import { Badge, Field, JsonTree, Num, Select, Text } from './ui';

export interface SampleQuery { origin: string; destination: string; location: string; departDate: string; returnDate: string; adults: number; currency: string; locale: 'en' | 'ar'; tripType: 'oneway' | 'round' }

export function defaultSample(category: string): SampleQuery {
  const iso = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  return { origin: 'LON', destination: 'DXB', location: 'Dubai', departDate: iso(30), returnDate: iso(37), adults: 1, currency: 'GBP', locale: 'en', tripType: 'round' };
}

export function sampleToQuery(s: SampleQuery, category: string) {
  const q: Record<string, unknown> = { adults: s.adults, currency: s.currency, locale: s.locale, departDate: s.departDate, children: 0, infants: 0 };
  if (category === 'flights') Object.assign(q, { origin: s.origin, destination: s.destination, tripType: s.tripType, returnDate: s.tripType === 'round' ? s.returnDate : undefined });
  else Object.assign(q, { origin: s.origin || undefined, destination: s.destination || s.location, location: s.location, returnDate: s.returnDate, rooms: 1 });
  return q;
}

export function SampleForm({ value, onChange, category }: { value: SampleQuery; onChange: (v: SampleQuery) => void; category: string }) {
  const set = (k: keyof SampleQuery) => (v: any) => onChange({ ...value, [k]: v });
  return (
    <div class="grid g6">
      {category === 'flights' ? (
        <>
          <Field label="{origin}"><Text value={value.origin} onInput={(v) => set('origin')(v.toUpperCase())} mono /></Field>
          <Field label="{destination}"><Text value={value.destination} onInput={(v) => set('destination')(v.toUpperCase())} mono /></Field>
          <Field label="Trip"><Select value={value.tripType} options={[['round', 'Round trip'], ['oneway', 'One way']]} onChange={set('tripType')} /></Field>
        </>
      ) : (
        <>
          <Field label="{location}"><Text value={value.location} onInput={set('location')} /></Field>
          <Field label="{destination}" hint="City code"><Text value={value.destination} onInput={(v) => set('destination')(v.toUpperCase())} mono /></Field>
        </>
      )}
      <Field label="{depart_date}"><input type="date" value={value.departDate} onInput={(e) => set('departDate')((e.target as HTMLInputElement).value)} /></Field>
      {(category !== 'flights' || value.tripType === 'round') && <Field label="{return_date}"><input type="date" value={value.returnDate} onInput={(e) => set('returnDate')((e.target as HTMLInputElement).value)} /></Field>}
      <Field label="{adults}"><Num value={value.adults} min={1} max={9} onInput={set('adults')} /></Field>
      <Field label="{currency}"><Text value={value.currency} onInput={(v) => set('currency')(v.toUpperCase())} mono /></Field>
      <Field label="{locale}"><Select value={value.locale} options={['en', 'ar']} onChange={set('locale')} /></Field>
    </div>
  );
}

const COLS: Record<string, string[]> = {
  flights: ['price', 'currency', 'airline', 'flight_number', 'origin', 'destination', 'depart_at', 'duration', 'stops', 'deeplink'],
  hotels: ['price', 'currency', 'hotel_name', 'title', 'stars', 'rating', 'city', 'check_in', 'deeplink'],
};

export function OffersTable({ offers, category }: { offers: any[]; category: string }) {
  if (!offers.length) return <p class="muted">No offers mapped. An item needs a numeric price to count.</p>;
  let cols = COLS[category] || ['price', 'currency', 'price_basis', 'title', 'subtitle', 'location', 'duration_text', 'rating', 'deeplink'];
  const present = new Set(offers.flatMap((o) => Object.keys(o).filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== '')));
  cols = cols.filter((c) => present.has(c) || c === 'price');
  return (
    <div class="scroll-x">
      <table class="t compact">
        <thead><tr>{cols.map((c) => <th>{c}</th>)}</tr></thead>
        <tbody>{offers.slice(0, 30).map((o) => <tr>{cols.map((c) => <td class={c === 'deeplink' ? 'mono trunc' : ''} title={String(o[c] ?? '')}>{o[c] === undefined || o[c] === null ? <span class="muted">—</span> : String(o[c])}</td>)}</tr>)}</tbody>
      </table>
      {offers.length > 30 && <p class="muted small">Showing 30 of {offers.length}.</p>}
    </div>
  );
}

export function TestResult({ result, onPick, selected, mappedOffers, category, liveNote }: {
  result: any; onPick?: (path: string, value: unknown, isArray: boolean) => void; selected?: string; mappedOffers?: any[]; category: string; liveNote?: string;
}) {
  const [pi, setPi] = useState(0);
  if (!result) return null;
  const previews: any[] = result.previews || [];
  const offers = mappedOffers ?? result.offers ?? [];
  return (
    <div class="test-result">
      <div class="row wrap">
        {result.ok ? <Badge tone="ok">● Request OK</Badge> : <Badge tone="bad">■ Failed</Badge>}
        <span class="muted">{result.ms} ms</span>
        {result.offerCount !== undefined && <span class="muted">{result.offerCount} offers mapped by the server</span>}
        {result.health && <span>{result.health.message}</span>}
      </div>
      {result.error && <div class="err">{result.error}</div>}
      {result.providerError && <div class="err">Provider reported an error: {result.providerError}</div>}
      {result.warnings?.length > 0 && <details class="warn-box" open={result.offerCount === 0}><summary>{result.warnings.length} mapping warnings</summary><ul>{result.warnings.slice(0, 20).map((w: string) => <li>{w}</li>)}</ul></details>}
      {result.sampleDeepLink && <p class="small">Sample deep link (sub-ID <code>gl_test_subid</code>): <code class="break">{result.sampleDeepLink}</code></p>}
      {result.deepLinkError && <div class="err">Deep link: {result.deepLinkError}</div>}
      {result.bookedOnCheckout && <p class="muted small">These fares are sold on GraceLink's own checkout, so there is no partner link.</p>}

      <div class="split">
        <section>
          <h3>Raw response {previews.length > 1 && <Select value={String(pi)} options={previews.map((_, i) => [String(i), `page/poll ${i + 1}`] as [string, string])} onChange={(v) => setPi(Number(v))} />}</h3>
          {onPick && <p class="muted small">Click <em>use as results list</em> on the array of results, then pick a field on the right (◎) and click a value here.</p>}
          {result.previewCut && <p class="muted small">The answer is very long, so long lists are shortened here. The offers on the right come from the whole answer.</p>}
          <div class="tree-box">{previews[pi]?.data ? <JsonTree data={previews[pi].data} onPick={onPick} selected={selected} /> : <span class="muted">No response body.</span>}</div>
        </section>
        <section>
          <h3>Mapped result</h3>
          {liveNote && <p class="muted small">{liveNote}</p>}
          <OffersTable offers={offers} category={category} />
        </section>
      </div>

      <details>
        <summary>HTTP exchanges ({result.exchanges?.length || 0}), secrets masked</summary>
        {(result.exchanges || []).map((x: any) => (
          <div class="exchange">
            <div><strong>{x.method}</strong> <code class="break">{x.url}</code></div>
            <div class="muted small">{x.label} · status {x.status ?? '—'} · {x.ms} ms{x.bytes ? ` · ${x.bytes.toLocaleString()} bytes` : ''}{x.error ? ` · ${x.error}` : ''}</div>
            <pre>{Object.entries(x.requestHeaders || {}).map(([k, v]) => `${k}: ${v}`).join('\n')}{x.requestBody ? '\n\n' + x.requestBody : ''}</pre>
            {x.responseText && <pre class="resp">{x.responseText.slice(0, 4000)}{x.responseText.length > 4000 ? '\n…' : ''}</pre>}
          </div>
        ))}
      </details>
    </div>
  );
}
