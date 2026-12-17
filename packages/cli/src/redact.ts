const URL_PATTERN = /https?:\/\/[^\s"'<>)\]]+/gi;

/** Replaces every http(s) URL in `text` with its origin, dropping userinfo, path, query and fragment. */
export function redactUrls(text: string): string {
  return text.replace(URL_PATTERN, (match) => {
    const trailing = /[.,;:!?]+$/.exec(match)?.[0] ?? '';
    const candidate = trailing ? match.slice(0, -trailing.length) : match;
    try {
      return new URL(candidate).origin + trailing;
    } catch {
      return 'URL' + trailing;
    }
  });
}
