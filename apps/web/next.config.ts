import type { NextConfig } from "next";

/**
 * Static export, deliberately.
 *
 * Every part of Slipway that does work — WebRTC, chunking, hashing, file
 * writes — runs in the browser. There is nothing to render on a server, so
 * the app builds to plain files and goes on a CDN with free unlimited
 * bandwidth. Running a Node server would add cost and a cold start for no
 * benefit, and the signaling server is the only thing that needs to be
 * long-lived.
 */
const nextConfig: NextConfig = {
  output: "export",
  reactStrictMode: true,
  images: { unoptimized: true },
  // Served from a static host, so emit directory-style paths.
  trailingSlash: true,
};

export default nextConfig;
