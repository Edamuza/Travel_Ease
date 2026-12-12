# One React codebase, two builds: website and app

The Tauri project (src-tauri) lives inside Travel_Ease_Frontend. The same React code produces two builds. The app build contains the Traveler screens. The web build contains the informational pages and the Business Owner / LGU Admin portal. We chose this over a separate app package so components don't get duplicated and drift apart.

## Consequences

- The app cannot rely on window.location.origin. Google OAuth in the app returns through a custom-scheme deep link (Tauri deep-link plugin), registered in Supabase's redirect allow-list. Plan invite links stay https and open the website until App Links / Universal Links are added.
- The app calls a dedicated API domain that points directly at Railway, and the Tauri origins are added to ALLOWED_ORIGINS. The website keeps using the Vercel /api proxy.
