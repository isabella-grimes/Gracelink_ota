/** XML parsing + XPath evaluation (pure JS, works in Cloudflare Workers and Node). */
import { DOMParser } from '@xmldom/xmldom';
import * as xpath from 'xpath';

export function parseXml(text: string): Document {
  if (/<!DOCTYPE/i.test(text) || /<!ENTITY/i.test(text)) {
    // block XXE / entity expansion attacks outright
    throw new Error('XML documents with DOCTYPE/ENTITY declarations are not accepted');
  }
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => { if (level !== 'warning') errors.push(msg); },
  } as any).parseFromString(text, 'text/xml');
  if (errors.length || !doc || !doc.documentElement) throw new Error('Invalid XML: ' + (errors[0] || 'empty document'));
  return doc as unknown as Document;
}

function selector(namespaces?: Record<string, string>) {
  return namespaces && Object.keys(namespaces).length ? xpath.useNamespaces(namespaces) : xpath.select;
}

export function xpathNodes(node: Node, expr: string, namespaces?: Record<string, string>): Node[] {
  const r = selector(namespaces)(expr, node as any);
  if (Array.isArray(r)) return r as unknown as Node[];
  return [];
}

export function xpathValue(node: Node, expr: string, namespaces?: Record<string, string>): string | number | boolean | undefined {
  const r = selector(namespaces)(expr, node as any);
  if (Array.isArray(r)) {
    const n = r[0] as any;
    if (!n) return undefined;
    return n.nodeValue != null && n.nodeType === 2 ? n.nodeValue : (n.textContent ?? undefined);
  }
  return r as any;
}

/** Convert an XML element tree into plain JSON for previews in the admin mapper. */
export function xmlToJson(node: Node, depth = 0): unknown {
  if (depth > 40) return null;
  const el = node as Element;
  if (node.nodeType === 9) return { [(node as Document).documentElement.nodeName]: xmlToJson((node as Document).documentElement, depth + 1) };
  const obj: Record<string, unknown> = {};
  if (el.attributes) for (let i = 0; i < el.attributes.length; i++) obj['@' + el.attributes[i].name] = el.attributes[i].value;
  let text = '';
  let hasElements = false;
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1) {
      hasElements = true;
      const v = xmlToJson(c, depth + 1);
      const k = c.nodeName;
      if (k in obj) obj[k] = Array.isArray(obj[k]) ? [...(obj[k] as unknown[]), v] : [obj[k], v];
      else obj[k] = v;
    } else if (c.nodeType === 3 || c.nodeType === 4) text += c.nodeValue;
  }
  if (!hasElements && Object.keys(obj).length === 0) return text.trim();
  if (text.trim()) obj['#text'] = text.trim();
  return obj;
}
