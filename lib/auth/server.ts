import { createNeonAuth } from "@neon/auth/next/server";

// Neon hosts the auth server: accounts and sessions are in the neon_auth schema of our database.
export const auth = createNeonAuth({
  baseUrl: process.env.NEON_AUTH_BASE_URL!,
  cookies: { secret: process.env.NEON_AUTH_COOKIE_SECRET! },
});
