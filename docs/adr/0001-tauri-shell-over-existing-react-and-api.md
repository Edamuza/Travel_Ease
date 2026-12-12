# Native app is a Tauri 2 shell over the existing React frontend and Express API

TravelEase needs installable Android and iOS apps (desktop comes free). We wrap the existing React/Vite frontend in a Tauri 2 (Rust) shell and keep the Express + Prisma API as the backend, rather than rewriting the UI (Leptos/Dioxus) or the API (Axum) in Rust. "Built with Rust" means the native shell and native capabilities, not a rewrite: the auth, roles, Travel Plan state machine and business registration flow are working, tested code we keep.

## Considered Options

- Full Rust rewrite (Leptos/Dioxus UI + Axum API): rejected, throws away tested domain logic for no user-visible gain.
- Rust API rewrite only (Axum): rejected for now, no measured performance or cost problem justifies it.

## Consequences

- iOS App Store review may reject a thin web wrapper (guideline 4.2, unverified at time of writing), so the app must carry native value (e.g. offline plans, push, location) beyond the website.
