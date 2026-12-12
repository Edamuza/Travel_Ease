---
name: TravelEase mobile
colors:
  primary: "#0359B4"
  paper: "#F6F8FB"
  ink: "#102438"
  secondary: "#495E71"
  night-paper: "#0C141E"
  night-tint: "#91C7FF"
  me: "#0A7AFF"
typography:
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'
    fontSize: "1.0625rem"
  title:
    fontSize: "2.125rem"
    fontWeight: 700
rounded:
  grouped: "20px"
  feature: "24px"
spacing:
  phone: "20px"
  section: "28px"
---

## Overview
Travelers use this iOS surface one-handed. The illustrated view across Taal Lake anchors Explore. Real Business photos carry the rest of the screen, with category artwork while images load or fail.

## Layout
Use a large collapsing title, a single scrolling column, and no more than four tab destinations. Respect every safe area. Keep targets at least 44pt and date pickers native.

## Elevation & Depth
Reserve Liquid Glass for floating controls, navigation and previews. Blur and saturate what moves behind them, with an inset highlight and diffuse shadow. Use opaque surfaces for reading and a dark scrim for photo captions. Night mode, reduced transparency and reduced motion follow the device.

## Components
Use Lucide line icons. Blue identifies actions, gold marks ratings. A date groups each day’s Activities; a generated Slot goes above the Business name. Reuse `domain.ts` for Philippine hours and PHP amounts. Location is asked for only from a tap on Near me or the map’s locate button, through `hooks/nearMe.ts`; the brighter `--me` blue is reserved for the Traveler’s own dot. Without a position, say why in an opaque card and keep browsing one tap away. All mobile CSS lives under `.te-app` or uses the `te-` prefix.
