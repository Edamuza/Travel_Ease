# On-device Apple Intelligence powers an assistant; the Itinerary Generator stays deterministic

Amends ADR 0002. The iOS app adds "Ask TravelEase", an assistant that runs on Apple's on-device foundation model (Foundation Models framework, iOS 26+, Apple Intelligence devices). ADR 0002 ruled out generative LLMs in v1 because a model can invent Businesses that don't exist. We keep that guarantee another way: the assistant can only name Businesses through tools we write (search Businesses, get a Business, add one to a Travel Plan, run the Itinerary Generator), and our code validates every Business ID against the API before anything is shown or saved. The Itinerary Generator itself does not change: it still builds Drafts with deterministic ranking (and Jev later, per ADR 0002); the assistant can only call it.

We call the model through our own small Swift Tauri plugin rather than a community plugin, so no third-party native code ships in the app. The model runs on the device: no API key, no per-request cost, and Trip Request details stay on the phone.

## Considered Options

- Keep ADR 0002 unchanged (no generative AI): rejected; the founder wants an AI assistant now, and the tool-grounding plus ID validation keeps the no-invented-Businesses rule.
- A cloud LLM through the backend: deferred; adds cost, a key to protect, and sends Traveler data off the device.
- Community Tauri plugin (hypothesi/tauri-plugin-device-ai-apis): rejected for now; third-party Swift in the app bundle.

## Consequences

- Only works on Apple Intelligence devices with Apple Intelligence enabled and its model downloaded. Everywhere else (Android, older iPhones, the website) the assistant is hidden or shows that it is unavailable; every feature it offers must also be reachable without it.
- Assistant replies are prose; any Business they mention must come from a tool result, and the UI renders Businesses from validated data, never from model text.
- Private Cloud Compute needs an Apple entitlement and is out of scope until the paid organization account exists (ADR 0008).
