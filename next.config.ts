import type { NextConfig } from 'next';

const mobileExport = process.env.FRAME_DESK_EXPORT === '1';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  serverExternalPackages: ['onnxruntime-web'],
  webpack: (config) => {
    config.resolve.fallback = {
      ...(config.resolve.fallback ?? {}),
      fs: false,
      path: false,
      crypto: false,
      os: false,
    };
    return config;
  },
  ...(mobileExport ? { output: 'export' as const, images: { unoptimized: true }, trailingSlash: true } : {}),
};

export default nextConfig;
