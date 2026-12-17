// Any scheme://… token up to whitespace, so a key after a quote, paren or non-http scheme is never left behind.
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const TRAILING = /[.,;:!?"'<>)\]]+$/;

/** Replaces every scheme://… URL in `text` with scheme and host only, dropping userinfo, path, query and fragment. */
export function redactUrls(text: string): string {
  return text.replace(URL_PATTERN, (match) => {
    const trailing = TRAILING.exec(match)?.[0] ?? '';
    const candidate = trailing ? match.slice(0, -trailing.length) : match;
    try {
      const u = new URL(candidate);
      return `${u.protocol}//${u.host}${trailing}`;
    } catch {
      return 'URL' + trailing;
    }
  });
}
