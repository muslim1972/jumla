import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 2592000,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "hslpavldgvlpkvqgogcc.supabase.co",
      },
      {
        protocol: "https",
        hostname: "images.openfoodfacts.org",
        pathname: "/images/products/**",
      },
      {
        protocol: "https",
        hostname: "images.openbeautyfacts.org",
        pathname: "/images/products/**",
      },
      {
        protocol: "https",
        hostname: "images.openpetfoodfacts.org",
        pathname: "/images/products/**",
      },
      {
        protocol: "https",
        hostname: "images.openproductsfacts.org",
        pathname: "/images/products/**",
      },
    ],
  },
  turbopack: {},
  experimental: {
    // كاش Turbopack بين البنود لتسريع عمليات next build المتتالية
    turbopackFileSystemCacheForBuild: true,
  },
};

export default nextConfig;
