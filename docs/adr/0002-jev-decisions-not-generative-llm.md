# Itinerary Generator uses Jev for decisions; code assembles the plan; no generative LLM in v1

The Itinerary Generator turns a Trip Request into a Draft Travel Plan. Our code pulls candidate Businesses from the database. TypeSafe's Jev, a non-generative decision model, then scores and chooses among those candidates, and our code assembles the Activities. Any prose comes from templates. We picked this over having a generative LLM write the plan because Jev can only return options we supplied, so it cannot invent Businesses that don't exist. It is also cheap ($0.042 per 1M input tokens, priced Nov 2026) and fast. Jev is called only from the Express backend, behind auth with per-user rate limits, because a key shipped in the Tauri app bundle would leak.

## Considered Options

- LLM writes the whole plan with Jev as a guardrail: rejected, because the LLM can hallucinate Businesses, needs parsing, and costs more.
- Jev decisions plus an LLM-written narrative: deferred to a later version, only if users ask for it.
- Calling Jev from the app: rejected, because the key would leak.

## Consequences

- Each Jev Choice question is capped at 255 options, so code has to pre-filter candidates.
- Depends on a closed, API-only vendor (TypeSafe/OpenRouter). The generator therefore never fails because Jev failed: on timeout (~3s), error or quota exhaustion it falls back to deterministic ranking (rating, then distance from lodging) over the same Slots, and the plan is marked as ranked without AI.
- Low-confidence picks are kept and flagged with alternatives, never silently dropped.
