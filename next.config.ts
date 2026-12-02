import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every screen is behind a signed-in session, so pages render per request.
  experimental: { authInterrupts: true },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
