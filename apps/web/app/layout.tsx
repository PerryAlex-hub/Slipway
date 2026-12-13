import type { Metadata, Viewport } from "next";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TAGLINE,
  SITE_URL,
} from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} — ${SITE_TAGLINE.toLowerCase()}`,
    template: `%s — ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    "send large files",
    "peer to peer file transfer",
    "share files without upload",
    "resumable file transfer",
    "webrtc file sharing",
    "no signup file transfer",
    "send files between devices",
    "private file sharing",
  ],
  category: "technology",
  alternates: { canonical: "/" },
  // Real files with real extensions, from public/. Next can generate these
  // from the app directory, but a static export writes them without an
  // extension, and a CDN serving plain files then sends the wrong content
  // type and every scraper refuses the image. See scripts/make-images.mjs.
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: `${SITE_NAME} — ${SITE_TAGLINE.toLowerCase()}`,
    description: SITE_DESCRIPTION,
    locale: "en",
    images: [
      {
        url: "/opengraph-image.png",
        width: 1200,
        height: 630,
        alt: `${SITE_NAME} — ${SITE_TAGLINE.toLowerCase()}`,
        type: "image/png",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} — ${SITE_TAGLINE.toLowerCase()}`,
    description: SITE_DESCRIPTION,
    images: ["/opengraph-image.png"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
  formatDetection: { telephone: false, address: false, email: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // One colour, because the interface has one. It was still declaring a
  // light scheme from before the palette was cut back to a single scale.
  themeColor: "#0a0a0b",
  colorScheme: "dark",
  // Shrink the layout viewport when the on-screen keyboard opens, so a
  // bottom-docked sheet rides above it instead of sitting behind it. This
  // is the whole fix for "I cannot see the code boxes while typing".
  interactiveWidget: "resizes-content",
};

/**
 * Structured data, so a search result can say what this is rather than
 * guessing from the copy. Free and no-login are the two facts worth
 * stating in machine-readable form.
 */
const schema = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: SITE_NAME,
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  applicationCategory: "UtilitiesApplication",
  operatingSystem: "Any device with a modern web browser",
  browserRequirements: "Requires WebRTC support",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  featureList: [
    "No account or sign-up",
    "No file size limit",
    "Files are never stored on a server",
    "Resumes an interrupted transfer where it stopped",
    "Send plain text as well as files",
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        <script
          type="application/ld+json"
          // The content is a literal defined above, not anything a peer or
          // a URL can reach, so there is nothing here to inject.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
        />
      </body>
    </html>
  );
}
