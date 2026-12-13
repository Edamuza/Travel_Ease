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
Use Lucide line icons. Blue identifies actions, gold marks ratings. A date groups each day’s Activities; a generated Slot goes above the Business name. Reuse `domain.ts` for Philippine hours and PHP amounts. Location is asked for only from a tap on Near me or the map’s locate button, through `hooks/nearMe.ts`; the brighter `--me` blue is reserved for the Traveler’s own dot. Without a position, say why in an opaque card and keep browsing one tap away. A destructive action never hangs on one gesture: a Trips row slides aside to uncover a red Delete that stays in the reading order for VoiceOver and keyboards, a glass sheet from the thumb edge confirms it, and a glass Undo toast above the tab bar holds the request for five seconds, or up to thirty while focus rests on Undo. A failed delete waits its turn behind an Undo, then shows for its full time. A sheet with a text field hangs from the top instead, clear of the keyboard. Menus are thick glass that grows from the button, labels leading and icons trailing, with the destructive item set apart in the danger colour. Offer only what the Traveler’s role allows: Delete to the owner, Rename to the owner or an Admin, reordering to whoever can edit stops. An item that needs a connection stays focusable offline with `aria-disabled` and a line saying why. Stop order is the server’s; a failed save puts the stops back and says so in one quiet line. All mobile CSS lives under `.te-app` or uses the `te-` prefix.

## Offline
Travel Plans are read-only offline (ADR 0005). One glass capsule under the navigation says “You’re offline. Saved trips are still here.”, turns into “Back online” for a moment, then leaves; it never takes a tap, and screens make room for it through `--net`. Nothing else changes colour: offline is a state, not an alarm. Trips shows what is on the phone (“Saved today 9:42”) and what still needs one visit online (“Open online to save”, a row that waits). The planner keeps stops, slots and photos, draws every leg as a dashed straight line and labels it and the day total “straight-line”. Controls that write stay where they are, dimmed, pointing at one “Needs a connection” line through `needsConnection()` in `components/Offline.tsx`; a filled button fades toward the paper instead of going see-through. Missing map tiles leave a faint grid, a failed photo keeps its category artwork and is tried again once online, and a screen with nothing saved says what is missing and how to get it instead of loading forever. A sheet that writes (Rename, Delete) closes when the phone goes offline, and a write refused at the last moment says it needs a connection rather than failing silently.

Offline means the phone has no connection. A server that does not answer is a different state and never says “offline”: the capsule reads “Can’t reach TravelEase right now. Showing saved trips.” and recovers as “Connected again”; nothing is dimmed, saved trips show how old their copy is, and whatever isn’t on the phone says “Couldn’t load this trip. Try again in a moment.” with Try again. The first launch has nothing saved, so with no connection the screen itself says “Connect to the internet to set up TravelEase the first time. After that, saved trips work offline.” and the capsule keeps quiet. Ask stays usable offline, since Apple Intelligence reads the question on the iPhone, under one calm note; without the Businesses directory on the phone it says so and Send waits.
