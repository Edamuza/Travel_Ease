import api, { type AuthUser } from "../../services/api";
import { assertOnline } from "./connectivity";

export const DEMO_TOKEN_REFRESH_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Decodes the JWT `exp` claim in milliseconds since Unix epoch.
 * Returns null if the token is malformed or has no numeric `exp`.
 */
export function decodeJwtExpMs(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded = atob(padded);
    const payload = JSON.parse(decoded) as { exp?: unknown };
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
      return null;
    }
    return payload.exp * 1000;
  } catch {
    return null;
  }
}

/**
 * Returns true when the demo JWT is missing, unparseable, or has fewer than
 * 7 days remaining before expiry.
 */
export function shouldRefreshDemoToken(
  token: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!token || !token.trim()) return true;
  const expMs = decodeJwtExpMs(token);
  if (expMs === null) return true;
  return expMs - nowMs < DEMO_TOKEN_REFRESH_THRESHOLD_MS;
}

/**
 * Refreshes the demo Traveler session without deleting any existing token first,
 * so concurrent requests or a failed refresh never wipe out a working token.
 */
export async function refreshDemoSession(): Promise<AuthUser> {
  assertOnline("sign in");
  const { data } = await api.post<{ token: string; user: AuthUser }>(
    "/user/demo_login",
  );
  if (typeof data?.token !== "string" || !data.token || !data.user?.user_id) {
    throw new Error("Invalid demo session");
  }
  try {
    localStorage.setItem("token", data.token);
  } catch {
    // Storage unavailable
  }
  return data.user;
}
