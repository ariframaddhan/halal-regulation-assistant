import { execSync } from "node:child_process";
import type { NextConfig } from "next";

/** The commit that is being built, for the question log. */
function appVersion() {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA;
  if (commit) return commit.slice(0, 7);
  try {
    return execSync("git describe --always --dirty", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown"; // built without git
  }
}

const nextConfig: NextConfig = {
  env: { APP_VERSION: appVersion() },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
