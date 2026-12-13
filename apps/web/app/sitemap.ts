import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

/** One page, but crawlers still want to be told about it. */
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${SITE_URL}/`,
      changeFrequency: "monthly",
      priority: 1,
    },
  ];
}
