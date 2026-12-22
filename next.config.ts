import type { NextConfig } from "next";

const headers = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  output: process.env.BUILD_STANDALONE ? "standalone" : undefined,
  poweredByHeader: false,
  serverExternalPackages: ["tesseract.js", "@napi-rs/canvas", "mammoth", "unpdf"],
  outputFileTracingIncludes: { "/*": ["./node_modules/@tesseract.js-data/eng/**", "./node_modules/tesseract.js/**", "./node_modules/tesseract.js-core/**"] },
  experimental: { serverActions: { bodySizeLimit: "40mb" } },
  async headers() {
    return [
      { source: "/:path*", headers },
      // Everything except the chat window refuses to be framed; /embed sets its own policy per agent.
      { source: "/((?!embed/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' https://checkout.stripe.com https://checkout.paystack.com https://checkout.flutterwave.com" }] },
    ];
  },
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};

export default nextConfig;
