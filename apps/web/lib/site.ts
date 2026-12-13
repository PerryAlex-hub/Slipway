/**
 * Where this build will be served from.
 *
 * Open Graph tags, the canonical link and the sitemap all need absolute
 * URLs, and a static export has no request to infer them from — the value
 * has to be known at build time.
 *
 * Vercel sets VERCEL_PROJECT_PRODUCTION_URL on every build, so the common
 * case needs no configuration. Set NEXT_PUBLIC_SITE_URL to override it,
 * which is what a custom domain needs: the Vercel variable keeps pointing
 * at the *.vercel.app host even once a domain is attached, and a canonical
 * URL pointing at the wrong host splits the page's ranking between two
 * addresses.
 *
 * These are read at build time, not in the browser, so the bare names are
 * fine here.
 */
function resolve(): string {
  const explicit = process.env["NEXT_PUBLIC_SITE_URL"];
  if (explicit) return explicit.replace(/\/+$/, "");

  const vercel = process.env["VERCEL_PROJECT_PRODUCTION_URL"];
  if (vercel) return `https://${vercel}`;

  return "http://localhost:5173";
}

export const SITE_URL = resolve();

export const SITE_NAME = "Slipway";

export const SITE_TAGLINE = "Send any file, any size, to anyone, anywhere";

export const SITE_DESCRIPTION =
  "Send any file, any size, to anyone, anywhere. Files travel directly between " +
  "devices over an encrypted peer-to-peer connection, resume where they stopped " +
  "if interrupted, and are never stored on a server. No account, no upload limit.";
