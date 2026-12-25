/** Reader for server-sent events (text/event-stream), whose text arrives in pieces that can be cut anywhere. */

export interface SseMessage { /** "message" when the sender gave none */ event: string; data: string }

export interface SseReader {
  push(text: string): void;
  /** the stream is over: hands on a last message whose closing blank line is missing */
  end(): void;
}

export function sseReader(onMessage: (m: SseMessage) => void): SseReader {
  let line: string[] = []; // pieces of the line that is still arriving
  let event = '', data: string[] = [];

  const finish = () => {
    const m = { event: event || 'message', data: data.join('\n') };
    const any = data.length > 0;
    event = ''; data = [];
    if (any) onMessage(m);
  };
  const read = (l: string) => {
    if (!l) return finish();
    const i = l.indexOf(':');
    if (i === 0) return; // a comment, sent to keep the connection open
    const field = i < 0 ? l : l.slice(0, i);
    const value = i < 0 ? '' : l.slice(l[i + 1] === ' ' ? i + 2 : i + 1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
  };

  return {
    push(text) {
      let from = 0;
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', from)) {
        line.push(text.slice(from, at));
        const l = line.join('');
        line = [];
        from = at + 1;
        read(l.endsWith('\r') ? l.slice(0, -1) : l);
      }
      if (from < text.length) line.push(text.slice(from));
    },
    end() {
      const l = line.join('');
      line = [];
      if (l) read(l);
      finish();
    },
  };
}
