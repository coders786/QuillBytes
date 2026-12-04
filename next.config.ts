import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "**.localhost",
    "**.run.app",
    "**.googleusercontent.com",
    "**.google.com",
    "**.web.app",
  ],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
