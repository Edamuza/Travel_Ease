import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

struct Reply: Encodable, Sendable {
    let text: String
    let businessIds: [Int]
    let planId: Int?
}

// Fast path (ADR 0009): the on-device model makes ONE short guided generation that only
// reads the request into an Intent. Our code then picks Businesses from API data, so the
// model never names a place and never loops on tool calls.

enum PlaceType: String, CaseIterable, Sendable {
    case food, cafe, hotel, nature, attraction, culture, shopping, spa, nightlife, services, any

    var categories: Set<String> {
        switch self {
        case .food: return ["Restaurants & Cafés", "Cafés", "Bars & Pubs"]
        case .cafe: return ["Cafés", "Restaurants & Cafés"]
        case .hotel: return ["Hotels & Resorts", "Wellness Retreats / Yoga"]
        case .nature: return ["Nature & Adventure", "Motorbike / Bicycle Rentals", "Theme Parks & Attractions"]
        case .attraction: return ["Theme Parks & Attractions", "Nature & Adventure", "Cultural & Heritage Tours"]
        case .culture: return ["Cultural & Heritage Tours", "Local Crafts & Artisans"]
        case .shopping: return ["Souvenir Shops", "Specialty Stores", "Local Crafts & Artisans"]
        case .spa: return ["Spas & Massage", "Wellness Retreats / Yoga"]
        case .nightlife: return ["Bars & Pubs"]
        case .services: return ["Pharmacies", "Bus Stops", "Travel Agencies / Package Providers",
                                "Coworking Spaces", "Event Venues"]
        case .any: return []
        }
    }

    var label: String {
        switch self {
        case .food: return "places to eat"
        case .cafe: return "cafés"
        case .hotel: return "places to stay"
        case .nature: return "nature spots"
        case .attraction: return "attractions"
        case .culture: return "culture spots"
        case .shopping: return "shops"
        case .spa: return "spas"
        case .nightlife: return "bars"
        case .services: return "services"
        case .any: return "places"
        }
    }

    // Used when the model is unavailable or too slow: plain keyword reading of the prompt.
    static func guess(_ text: String) -> PlaceType {
        let t = text.lowercased()
        let table: [(PlaceType, [String])] = [
            (.cafe, ["coffee", "cafe", "café", "latte", "tea"]),
            (.hotel, ["hotel", "stay", "resort", "room", "sleep", "lodging"]),
            (.spa, ["spa", "massage", "wellness", "yoga"]),
            (.nightlife, ["bar ", "beer", "drinks", "pub"]),
            (.shopping, ["souvenir", "pasalubong", "shop", "buy"]),
            (.culture, ["museum", "culture", "heritage", "art", "church"]),
            (.nature, ["nature", "walk", "hike", "view", "park", "lake", "taal"]),
            (.food, ["food", "eat", "lunch", "dinner", "breakfast", "bulalo", "restaurant"]),
        ]
        return table.first { $0.1.contains(where: t.contains) }?.0 ?? .any
    }

    static func guessPrice(_ text: String) -> Int? {
        guard let r = text.range(of: #"(₱|php|p)\s?([0-9][0-9,]*)"#, options: [.regularExpression, .caseInsensitive])
        else { return nil }
        return Int(text[r].filter(\.isNumber))
    }
}

/// Picks Businesses from API data. Pure: same inputs, same output.
func pick(_ all: [Business], place: PlaceType, keyword: String?, maxPrice: Int?) -> (items: [Business], relaxedPrice: Bool) {
    let key = keyword?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
    func hit(_ b: Business) -> Bool {
        guard key.count >= 3 else { return false }
        return b.name.lowercased().contains(key) || (b.description ?? "").lowercased().contains(key)
            || b.categories.contains { $0.name.lowercased().contains(key) }
    }
    let wanted = place.categories
    let inScope = all.filter { b in
        wanted.isEmpty ? (key.count < 3 || hit(b))
                       : b.categories.contains { wanted.contains($0.name) } || hit(b)
    }
    func rank(_ list: [Business]) -> [Business] {
        list.sorted {
            let (a, b) = (hit($0), hit($1))
            if a != b { return a }
            if ($0.rating ?? -1) != ($1.rating ?? -1) { return ($0.rating ?? -1) > ($1.rating ?? -1) }
            return $0.id < $1.id
        }
    }
    if let maxPrice, maxPrice > 0 {
        let affordable = inScope.filter { ($0.priceRange?.min ?? 0) <= maxPrice }
        if !affordable.isEmpty { return (Array(rank(affordable).prefix(6)), false) }
        return (Array(rank(inScope).prefix(6)), !inScope.isEmpty)
    }
    return (Array(rank(inScope).prefix(6)), false)
}

func describe(_ items: [Business], place: PlaceType, maxPrice: Int?, relaxedPrice: Bool) -> String {
    guard let first = items.first else {
        return "I couldn’t find \(place.label) for that in Tagaytay yet. Try another kind of place or a higher budget."
    }
    var text: String
    if relaxedPrice, let maxPrice {
        text = "Nothing is listed under ₱\(maxPrice), so here are the closest \(place.label)."
    } else if let maxPrice, maxPrice > 0 {
        text = "Here are \(items.count) \(place.label) from ₱\(maxPrice) or less. \(first.name) is the top-rated pick."
    } else {
        text = "Here are \(items.count) \(place.label) in Tagaytay. \(first.name) is the top-rated pick."
    }
    if let price = first.priceRange { text += " Prices there start at ₱\(price.min)." }
    return text
}

/// Shared directory, fetched once and reused for 5 minutes, so answers don't wait on the network.
actor Directory {
    static let shared = Directory()
    private var cached: (at: Date, items: [Business])?
    private var loading: Task<[Business], Error>?

    func all(_ api: TravelAPI) async throws -> [Business] {
        if let cached, Date().timeIntervalSince(cached.at) < 300 { return cached.items }
        if let loading { return try await loading.value }
        let task = Task { try await api.directory() }
        loading = task
        defer { loading = nil }
        let items = try await task.value
        cached = (Date(), items)
        return items
    }
}

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable struct Intent {
    @Generable enum Kind { case findPlaces, planTrip, other }
    @Generable enum Place { case food, cafe, hotel, nature, attraction, culture, shopping, spa, nightlife, services, any }
    @Generable enum Interest { case food, nature, adventure, culture, relax }

    @Guide(description: "findPlaces to look for places, planTrip to make a day-by-day trip, other for anything else")
    let kind: Kind
    @Guide(description: "Kind of place the traveler wants")
    let place: Place
    @Guide(description: "One short word from the request naming a food or thing, like coffee or bulalo. Empty if none.")
    let keyword: String
    @Guide(description: "Highest price in PHP if the traveler gave one, else 0")
    let maxPrice: Int
    @Guide(description: "Trip start date YYYY-MM-DD, empty if unknown")
    let startDate: String
    @Guide(description: "Trip end date YYYY-MM-DD, empty if unknown")
    let endDate: String
    @Guide(description: "Number of travelers, 0 if unknown")
    let partySize: Int
    @Guide(description: "Budget in PHP per person per day, 0 if unknown")
    let budgetPerDay: Int
    let interests: [Interest]
}

@available(iOS 26.0, *)
extension Intent.Place {
    var placeType: PlaceType { PlaceType(rawValue: String(describing: self)) ?? .any }
}

@available(iOS 26.0, *)
@MainActor
enum Warm {
    // One prewarmed session waits for the next question, so the model is already loaded.
    private static var next: LanguageModelSession?

    static func instructions() -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Asia/Manila")
        f.dateFormat = "EEEE, yyyy-MM-dd"
        return """
        Read a traveler's request about Tagaytay City and fill in the fields. Today is \(f.string(from: Date())).
        "Weekend" means the coming Saturday to Sunday. Prices are PHP. Use 0 or empty for anything not stated.
        """
    }

    static func prepare() {
        guard next == nil else { return }
        let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: instructions())
        session.prewarm()
        next = session
    }

    static func take() -> LanguageModelSession {
        defer { next = nil }
        return next ?? LanguageModelSession(model: SystemLanguageModel.default, instructions: instructions())
    }
}
#endif
