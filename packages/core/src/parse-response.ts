/** Reads a provider's answer, JSON or XML. Apart from mapping.ts, so that the admin panel's live preview does without the XML reader. */
import type { ParsedResponse } from './mapping';
import { parseXml, xmlToJson, xpathNodes, xpathValue } from './xml';

export function parseResponse(text: string, format: 'json' | 'xml' | 'auto', contentType = ''): ParsedResponse {
  let f = format;
  if (f === 'auto') {
    const t = text.trimStart();
    f = contentType.includes('xml') || t.startsWith('<') ? 'xml' : 'json';
  }
  if (f === 'xml') {
    const doc = parseXml(text);
    return { format: 'xml', root: doc, preview: xmlToJson(doc), xml: { nodes: xpathNodes, value: xpathValue } };
  }
  const json = JSON.parse(text);
  return { format: 'json', root: json, preview: json };
}
