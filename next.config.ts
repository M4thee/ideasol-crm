import type { NextConfig } from "next";

const invoiceAssets = [
  "./public/brand/ideasol-portal.png",
  "./public/fonts/DejaVuSans.ttf",
  "./assets/grants/pme2/Carlito-Bold.ttf",
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  outputFileTracingIncludes: {
    "/api/grant-portal/**": [
      "./public/fonts/DejaVuSans.ttf",
      "./assets/grants/pme2/Carlito-Bold.ttf",
    ],
    "/api/sales/*/accounting": invoiceAssets,
    "/api/sales/*/accounting/copy": [
      ...invoiceAssets,
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/@napi-rs/canvas-linux-*/**/*.node",
    ],
    "/api/grants/**": [
      "./public/brand/ideasol-portal.png",
      "./public/fonts/DejaVuSans.ttf",
      "./assets/grants/pme2/*.pdf",
      "./assets/grants/pme2/*.json",
      "./assets/grants/pme2/*.png",
      "./assets/grants/pme2/*.ttf",
    ],
  },
  allowedDevOrigins: ["127.0.0.1", "192.168.50.17"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "yjjqkjyzchljmvplrnpx.supabase.co",
        pathname: "/storage/v1/object/public/profit-reward-media/**",
      },
    ],
  },
  experimental: {
    proxyClientMaxBodySize: "50mb",
  },
};

export default nextConfig;
