/**
 * Only a real LinkedIn profile URL becomes a button — never a dead, odd or redirecting link.
 * Accepted: https://linkedin.com/in/<slug> or https://www.linkedin.com/in/<slug> (an optional
 * trailing slash). Company pages, /redir/redirect, country subdomains and the rest are refused.
 */
export function linkedinHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !(parsed.hostname === 'linkedin.com' || parsed.hostname === 'www.linkedin.com') ||
      !/^\/in\/[^/]+\/?$/.test(parsed.pathname)
    )
      return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * A prospect's profile link: https, any linkedin.com subdomain (uk., de.), and a /in/<slug> path.
 * The rep's own link uses the stricter linkedinHref above.
 */
export function linkedinProfileHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname;
    if (
      parsed.protocol !== 'https:' ||
      !(host === 'linkedin.com' || host.endsWith('.linkedin.com')) ||
      !/^\/in\/[^/]+/i.test(parsed.pathname)
    )
      return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
