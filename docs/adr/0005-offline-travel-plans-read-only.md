# Offline Travel Plans are read-only in v1

The app keeps a cached copy of the Traveler's Travel Plans (Activities, Business name, address, coordinates, hours) so they can be viewed offline. Editing needs a connection. We deliberately skipped offline editing and sync: Travel Plans have participants with roles, and merging conflicting edits from several devices would cost far more than it's worth for v1. Don't add offline writes without a new ADR covering conflict resolution.
