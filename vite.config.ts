import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "node:fs";

// `vite preview` serves the same security headers (CSP included) as production,
// so the e2e run catches anything the policy would block.
const vercel = JSON.parse(readFileSync(new URL("./vercel.json", import.meta.url), "utf8")) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const securityHeaders = Object.fromEntries((vercel.headers.find((h) => h.source === "/(.*)")?.headers ?? []).map((h) => [h.key, h.value]));

export default defineConfig({
  preview: { headers: securityHeaders },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.png", "apple-touch-icon.png"],
      manifest: {
        name: "BarHudking",
        short_name: "BarHudking",
        description: "Find Bangalore's best bars, pubs, breweries, cafés and restaurants",
        theme_color: "#100e0c",
        background_color: "#100e0c",
        display: "standalone",
        orientation: "portrait",
        start_url: "/",
        scope: "/",
        categories: ["food", "lifestyle", "travel"],
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "Map", url: "/map" },
          { name: "Saved", url: "/saved" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        // Place thumbnails are cached as they are viewed, not pre-downloaded.
        // The Firebase chunk is only fetched when accounts are configured and used.
        globIgnores: ["photos/**", "assets/social-*.js", "og.png"],
        navigateFallback: "/index.html",
        // Web Push handlers (notifications while the app is closed).
        importScripts: ["push-sw.js"],
        navigateFallbackDenylist: [/^\/data\//, /^\/api\//, /^\/\.well-known\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/social-[\w-]+\.js$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "social-chunk", expiration: { maxEntries: 2 } },
          },
          {
            // The place catalogue: serve the cached copy instantly, refresh in the background.
            urlPattern: ({ url }) => url.pathname === "/data/places.json",
            handler: "StaleWhileRevalidate",
            options: { cacheName: "places-data", expiration: { maxEntries: 2 } },
          },
          {
            // Map tiles from any provider: /{z}/{x}/{y}.png
            urlPattern: ({ url }) => /\/\d+\/\d+\/\d+(@2x)?\.(png|jpg)$/.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "map-tiles",
              expiration: { maxEntries: 600, maxAgeSeconds: 30 * 24 * 3600 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) => /googleusercontent\.com$|ggpht\.com$/.test(url.hostname) || url.pathname.startsWith("/photos/"),
            handler: "CacheFirst",
            options: {
              cacheName: "place-photos",
              expiration: { maxEntries: 300, maxAgeSeconds: 7 * 24 * 3600 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) => url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com",
            handler: "CacheFirst",
            options: {
              cacheName: "fonts",
              expiration: { maxEntries: 20, maxAgeSeconds: 365 * 24 * 3600 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
});
