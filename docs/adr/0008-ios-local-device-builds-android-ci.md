# iOS is developed in Xcode on the founder's Mac and iPhone; Android builds run in CI

The iOS app is developed and run from Xcode. Tauri generates the Xcode project under src-tauri/gen/apple, which is opened with `tauri ios dev --open`. It's installed on the founder's own iPhone. Signing uses his free personal Apple team (no paid Apple Developer Program for now). Android release builds (AAB) run in GitHub Actions with tauri-action, using keystore secrets. We chose local Xcode builds over macOS CI runners because they're faster to debug and need no exported certificates. iOS moves into CI once a paid organization account exists and TestFlight works.

## Consequences

- Free-team builds expire after 7 days and must be reinstalled from Xcode.
- Push notifications cannot be tested on iOS until a paid account exists. Android can still test push (ADR 0004).
- Associated Domains (Universal Links) are unavailable, so app login uses a custom URL scheme deep link (ADR 0006).
- App Store / TestFlight publishing needs the paid Vite SEO organization account, which requires a D-U-N-S number.
- The bundle / application ID is `app.travelease.mobile` on both platforms, matching the founder-owned travelease.app domain. It cannot change after the first store release.
