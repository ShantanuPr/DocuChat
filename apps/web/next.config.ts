import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    // The rewrite proxy cuts request bodies off at 10MB by default, which silently
    // broke large PDF uploads. Allow a bit more than the API's own 25MB limit.
    proxyClientMaxBodySize: "50mb",
  },
  // Proxy API calls through Next so the auth cookie is same-origin and we skip CORS entirely.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
