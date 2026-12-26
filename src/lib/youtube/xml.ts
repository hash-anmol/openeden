const UNSAFE_XML_DECLARATION = /<!DOCTYPE|<!ENTITY/i;

export function containsUnsafeXmlDeclarations(xml: string): boolean {
  return UNSAFE_XML_DECLARATION.test(xml);
}

export function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return match;
  });
}

function unwrapCdata(value: string): string {
  const trimmed = value.trim();
  const match = trimmed.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return match ? match[1] : trimmed;
}

export function cleanXmlText(value: string): string {
  return decodeXmlEntities(unwrapCdata(value)).trim();
}

/** Reads the first `<tag>` (optionally namespaced) text content. */
export function readXmlTag(xml: string, tag: string): string | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${escaped}>`, "i");
  const match = xml.match(re);
  return match ? cleanXmlText(match[1]) : null;
}

export function readXmlAttr(fragment: string, attr: string): string | null {
  const escaped = attr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b${escaped}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i");
  const match = fragment.match(re);
  if (!match) return null;
  const raw = match[2] ?? match[3] ?? "";
  return decodeXmlEntities(raw).trim();
}

export function readXmlSelfClosingTag(xml: string, tag: string): string | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<(?:[A-Za-z0-9_-]+:)?${escaped}(\\s[^>]*?)?\\/?>`, "i");
  const match = xml.match(re);
  if (!match) return null;
  const full = match[0];
  return full.endsWith("/>") ? full : full.slice(0, -1) + ">";
}

export function stripXmlTags(value: string): string {
  return decodeXmlEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}
