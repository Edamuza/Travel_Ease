# Firebase Cloud Messaging for mobile push on both platforms

Tauri 2 has no first-party remote push. We use Firebase Cloud Messaging for both Android and iOS (FCM relays to APNs) through a community Tauri plugin. The backend sends pushes driven by the existing notification model. We chose one token type and one send API over running FCM and APNs side by side. The cost is a Firebase project and a Google dependency next to Supabase.

## Consequences

- The plugin is community-maintained, not part of Tauri core. Pin its version and keep the push code behind a thin wrapper so it can be swapped.
- iOS needs an Apple Developer account with the Push Notifications entitlement.
