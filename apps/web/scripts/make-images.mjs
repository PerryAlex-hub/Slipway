/**
 * Renders the social card and the iOS home-screen icon to public/.
 *
 * Next can generate these from app/opengraph-image.tsx at build time, but a
 * static export writes them as extensionless files — `out/opengraph-image`,
 * not `out/opengraph-image.png`. A CDN serving the export as plain files
 * infers the content type from the extension, so those go out as
 * application/octet-stream and every scraper refuses them. Writing real
 * .png files avoids depending on the host to know better.
 *
 * Run with: npm run images --workspace @slipway/web
 * The output is committed, so a normal build needs nothing from this.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createElement as h } from "react";

// next/og ships as CommonJS with no exports map, which an ESM bare import
// will not resolve. Require it the way it expects to be required.
const { ImageResponse } = createRequire(import.meta.url)("next/og");

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "..", "public");

const INK = "#f2f2f3";
const BG = "#0a0a0b";

/** The radiating mark, as concentric rings. Satori has no arc geometry. */
function mark(scale) {
  const rings = [
    { size: 150, opacity: 0.16, width: 3 },
    { size: 106, opacity: 0.34, width: 3.5 },
    { size: 66, opacity: 0.68, width: 4 },
  ];

  return h(
    "div",
    {
      style: {
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        width: 150 * scale,
        height: 150 * scale,
      },
    },
    ...rings.map((ring) =>
      h("div", {
        key: ring.size,
        style: {
          position: "absolute",
          width: ring.size * scale,
          height: ring.size * scale,
          borderRadius: (ring.size * scale) / 2,
          border: `${ring.width * scale}px solid rgba(242, 242, 243, ${ring.opacity})`,
        },
      }),
    ),
    h("div", {
      style: {
        width: 26 * scale,
        height: 26 * scale,
        borderRadius: 13 * scale,
        background: INK,
      },
    }),
  );
}

const card = h(
  "div",
  {
    style: {
      width: "100%",
      height: "100%",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      background: BG,
      color: INK,
    },
  },
  // The mark sits above the type rather than behind it. Behind, the rings
  // cut straight through the wordmark at card sizes.
  h("div", { style: { display: "flex", marginBottom: 54 } }, mark(0.92)),
  h(
    "div",
    { style: { fontSize: 82, fontWeight: 700, letterSpacing: -3, display: "flex" } },
    "Slipway",
  ),
  h(
    "div",
    { style: { fontSize: 31, color: "#9b9ba2", marginTop: 18, display: "flex" } },
    "Send any file, any size, to anyone, anywhere",
  ),
  h("div", {
    style: {
      display: "flex",
      width: 92,
      height: 1,
      background: "rgba(242, 242, 243, 0.14)",
      marginTop: 40,
    },
  }),
  h(
    "div",
    { style: { fontSize: 22, color: "#65656c", marginTop: 26, display: "flex" } },
    "Peer to peer · Resumable · Never stored on a server",
  ),
);

const icon = h(
  "div",
  {
    style: {
      width: "100%",
      height: "100%",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: BG,
    },
  },
  mark(1),
);

async function render(element, size, name) {
  const response = new ImageResponse(element, size);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(join(publicDir, name), bytes);
  console.log(`${name}  ${size.width}x${size.height}  ${bytes.length} bytes`);
}

await mkdir(publicDir, { recursive: true });
await render(card, { width: 1200, height: 630 }, "opengraph-image.png");
await render(icon, { width: 180, height: 180 }, "apple-icon.png");
