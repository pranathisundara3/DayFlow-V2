import withPWAInit from "@ducanh2912/next-pwa";

const isTauri = process.env.TAURI_BUILD === "1";

const withPWA = withPWAInit({
  dest: "public",
  register: true,
  skipWaiting: true,
  disable: isTauri || process.env.NODE_ENV === "development",
});

/** @type {import('next').NextConfig} */
const nextConfig = isTauri
  ? {
      output: "export",
      images: { unoptimized: true },
      trailingSlash: true,
    }
  : {};

export default withPWA(nextConfig);
