import withPWAInit from "@ducanh2912/next-pwa";

const isTauri = process.env.TAURI_BUILD === "1";

const withPWA = withPWAInit({
  dest: "public",
  register: true,
  skipWaiting: true,
  // Pages never opened before show /offline instead of the browser's error page.
  // (cacheOnFrontEndNav / aggressiveFrontEndNavCaching were tried and served the wrong page offline: leave them off.)
  reloadOnOnline: true,
  fallbacks: { document: "/offline" },
  // Never keep API responses (notes, journal, expenses...) in the service-worker cache: it is shared by every account
  // that uses this browser and survives logout. Offline data lives in the app's own per-account IndexedDB store.
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    runtimeCaching: [
      { urlPattern: ({ url }) => url.pathname.startsWith("/api/"), handler: "NetworkOnly" },
    ],
  },
  disable: isTauri || process.env.NODE_ENV === "development" || process.env.DISABLE_PWA === "1",
});

// NEXT_DIST_DIR lets several builds (for example parallel test servers) use separate output folders.
const distDir = process.env.NEXT_DIST_DIR || ".next";

// Baseline security headers for the web build (static export for Tauri cannot set response headers).
// Microphone stays allowed for this origin because Capture records speech.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "microphone=(self), camera=(self), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

/** @type {import('next').NextConfig} */
const nextConfig = isTauri
  ? {
      output: "export",
      images: { unoptimized: true },
      trailingSlash: true,
    }
  : {
      distDir,
      poweredByHeader: false,
      // Hosted website: forward /api/* to the backend (set BACKEND_ORIGIN, e.g. https://dayflow-api-xxxx.onrender.com, and
      // NEXT_PUBLIC_BACKEND_URL=/api). The browser then talks to ONE site, so the login cookie is first-party. Without this,
      // iPhone Safari blocks the backend's cookie as a third-party cookie and users are signed out on every reload.
      async rewrites() {
        const origin = (process.env.BACKEND_ORIGIN || "").replace(/\/$/, "");
        return origin ? [{ source: "/api/:path*", destination: `${origin}/api/:path*` }] : [];
      },
      async headers() {
        return [
          { source: "/:path*", headers: securityHeaders },
          // The service worker and manifest must always be revalidated so app updates reach installed copies.
          { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
          { source: "/manifest.json", headers: [{ key: "Cache-Control", value: "no-cache" }] },
        ];
      },
    };

export default withPWA(nextConfig);
