/** Pages of the admin that are fetched when they are first opened, so that signing in does not load them all. */
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

export function page<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let Page: ComponentType<P> | undefined;
  return function Fetched(props: P) {
    const [state, setState] = useState<'loading' | 'ready' | 'failed'>(Page ? 'ready' : 'loading');
    useEffect(() => {
      if (!Page) load().then((c) => { Page = c; setState('ready'); }, () => setState('failed'));
    }, []);
    if (Page) return <Page {...props} />;
    if (state === 'loading') return <p class="muted" role="status">Loading…</p>;
    // most often: the site was updated while this tab was open, and the old file is gone
    return (
      <div class="notice warn">
        <p>This page could not be loaded. The admin may have been updated since you opened it.</p>
        <button type="button" class="b primary sm" onClick={() => location.reload()}>Load it again</button>
      </div>
    );
  };
}
