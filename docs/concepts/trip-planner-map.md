# Concept: Trip Planner with live map (mobile app)

Status: concept for the founder, 2026-12-12. Builds on the existing Travel Plan / Activity model and the
`/api/map/route` endpoint (road distance + duration + geometry, verified live: Tagaytay sample 3.6 km, 6 min).

## Job to be done

"While I build my Tagaytay trip, I want to find places, see where they are relative to my hotel and my
other stops, and know how far and how long the trip between them is, so my days are realistic."

## The screen: Trip Planner (`/trips/:id/plan`)

Map and plan on one screen, map on top, plan in a glass bottom sheet with three heights
(peek, half, full) that you drag with your finger.

```
 ┌───────────────────────────────┐
 │ ‹ Trips   Tagaytay weekend  ⋯ │  floating glass nav bar
 │ [Day 1 · Sat] [Day 2 · Sun]   │  day chips over the map
 │                               │
 │     (1)──────(2)              │  numbered pins in visit order
 │      🏠        \              │  lodging pin = home
 │                 (3)           │  road route drawn between stops
 ├───────────────────────────────┤
 │ ▬  Day 1 · 4 stops            │  drag handle (sheet)
 │ 12.4 km · 38 min driving · ₱2,450 est. │  day totals
 │ ┌───┐ 1 Balay Dako  Lunch     │  photo, name, slot
 │ └───┘ ★4.6 · ₱500–1,200       │
 │   ┆ 🚗 3.6 km · 6 min         │  connector: leg distance/time
 │ ┌───┐ 2 Sky Ranch  Afternoon  │
 │ └───┘ ★4.4 · ₱150–800         │
 │ [ + Add a place ]             │
 └───────────────────────────────┘
```

### Map behaviour
- Pins for the selected day only, numbered in visit order; the lodging is a home pin.
- Road route between consecutive stops from `/api/map/route` (one call per leg, cached per pair).
  Straight-line (haversine) distance shows instantly; road distance replaces it when it arrives.
- Tapping a pin scrolls the sheet to that stop and highlights it; tapping a stop flies the map to it.
- Switching day chips re-fits the map to that day's stops.

### Plan (sheet) behaviour
- Each stop: photo thumbnail (category fallback, never a broken image), name, Slot (breakfast, morning,
  lunch, afternoon, dinner), rating, PHP price range, open/closed warning for that slot.
- Between stops: connector with leg distance and time (car; walking icon when under 1 km).
- Day totals: total distance, total travel time, estimated spend (lowest price × party size).
- Reorder with drag handle; delete with swipe left. Route and totals recompute.
- Warnings: closed at that time, leg longer than 30 min, day over budget.
- Tap a stop: Business preview (photo gallery, hours, price, address, photo credit) with
  "Directions" (opens Apple Maps) and "Remove".

### Search inside the planner ("Add a place")
- Search field + grouped chips (Eat & drink, Stay, Nature, Culture, Shopping, Wellness, Services).
- Results list with photo, rating, price, and **distance from the previous stop (or the lodging)**.
- Sort: Nearest (default), Top rated, Cheapest.
- Results also appear on the map as lighter pins; tap pin or card for a preview.
- "Add" puts it on the selected day; the Slot is suggested from the position in the day and can be changed.

## Creating a Travel Plan
1. New trip: name (suggested "Tagaytay weekend"), dates, party size, budget per day (optional).
2. Lands in the Trip Planner on Day 1 with the map centred on Tagaytay and search open.
3. Optional "Fill my days" runs the Itinerary Generator (rule-based, ADR 0002) to pre-fill a Draft,
   which the Traveler then edits on the map.
4. Ask TravelEase results get an "Add to Day N" action that lands in the same planner.

## Data and API
- Uses existing: `create_plan`, `plans/:id`, `activities/:id`, `create_activity` (business_id,
  target_date, lat/lng, notes = Slot), `activity_edit/:id` (sort_order / target_date / notes),
  `delete_activity/:id`, `business/businesses`, `map/route`.
- No schema change expected; Activity already has lat, lng, sort_order, target_date, notes.
- Offline (ADR 0005): planner opens read-only from cache; distances shown from cache or straight-line.

## Out of scope for this pass
Live traffic (zone snapshots), turn-by-turn navigation, collaborators editing the same plan.
