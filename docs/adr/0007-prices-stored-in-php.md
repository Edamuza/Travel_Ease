# Business prices are stored in PHP; other currencies are display-only

TravelEase serves both international and local Travelers, but every Business is in the Philippines and Business Owners price in pesos. We keep prices stored in PHP, as plain integers with no currency column. The Traveler picks a display currency. Any budget they enter is converted to PHP before candidate filtering, using a daily exchange rate cached on the backend. We chose this over storing a currency per price because, with only PH destinations, every Business shares the same currency, and per-price currencies would make filtering and comparison much harder for no benefit.

## Consequences

- If destinations outside the Philippines are ever added, this decision has to be revisited.
- The frontend has one money formatter instead of hardcoded ₱ (there were 42 when this was decided).
