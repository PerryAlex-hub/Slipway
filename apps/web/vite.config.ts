import { defineConfig } from "vite";

export default defineConfig({
  server: {
    // Bind on all interfaces so a phone on the same Wi-Fi can load the page
    // during development. Testing from a second real device is the point.
    host: true,
    port: 5173,
  },
  build: {
    target: "es2022",
  },
});
