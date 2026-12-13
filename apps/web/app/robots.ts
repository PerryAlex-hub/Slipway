import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/**
 * Everything here is public and worth indexing — there is one page, and
 * it holds no user content. Rooms live behind a `#r=` fragment, which is
 * never sent to a server and cannot be crawled.
 */
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
