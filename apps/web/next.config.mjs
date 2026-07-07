/** @type {import('next').NextConfig} */
const nextConfig = {
  // Compile the workspace package (and its openapi-fetch dep) from the monorepo.
  transpilePackages: ['@fluentbd/shared'],
  reactStrictMode: true,
};

export default nextConfig;
