/** @type {import('next').NextConfig} */
const nextConfig = {
  // Compile the workspace package (and its openapi-fetch dep) from the monorepo.
  transpilePackages: ['@fluentbd/shared'],
  reactStrictMode: true,
  allowedDevOrigins: ['192.168.56.1'],
};

export default nextConfig;
