/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  images: {
    unoptimized: true,
  },
  allowedDevOrigins: ["100.101.0.58", "100.101.0.58:3000", "localhost:3000"],
};

module.exports = nextConfig;
