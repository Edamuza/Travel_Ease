/**
 * Build target (ADR 0006: one React codebase, two builds).
 *
 * "app" = Tauri mobile app build (`vite --mode app`, sets VITE_BUILD_TARGET=app).
 * "web" = website build (default).
 */
export type BuildTarget = "web" | "app";

export const BUILD_TARGET: BuildTarget =
  import.meta.env.VITE_BUILD_TARGET === "app" ? "app" : "web";

export const IS_APP_BUILD: boolean = BUILD_TARGET === "app";

/**
 * Demo switch for the app build: use a shared demo Traveler instead of showing login.
 * Set VITE_APP_AUTH_DISABLED=true in .env.app. Ignored in the web build.
 */
export const APP_AUTH_DISABLED: boolean =
  IS_APP_BUILD && import.meta.env.VITE_APP_AUTH_DISABLED === "true";
