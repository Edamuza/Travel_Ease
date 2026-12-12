import Foundation

enum AssistantFailure: String, Error {
    case unsupported, deviceNotEligible, appleIntelligenceNotEnabled, modelNotReady, unavailable
    case guardrail, contextExceeded, generation, tool, network, unauthorized, invalidRequest
    case notEnoughPlaces, cancelled, tripUnavailable
}

struct Business: Decodable, Sendable {
    struct Category: Decodable { let name: String }
    struct Location: Decodable { let address: String }
    struct Price: Codable { let min, max: Int }
    let id: Int
    let name, status: String
    let description: String?
    let categories: [Category]
    let location: Location
    let rating: Double?
    let priceRange: Price?

    var isPublic: Bool {
        id > 0 && !name.isEmpty && (status == "APPROVED" || status == "LGU_REGISTERED")
    }

    // Never include the owner, reviews, media or other raw API data in model context.
    struct Summary: Encodable {
        let id: Int
        let name, category, address: String
        let rating: Double?
        let priceRange: Price?
    }
    var summary: Summary {
        Summary(id: id, name: name, category: categories.first?.name ?? "",
                address: location.address, rating: rating, priceRange: priceRange)
    }
}

struct Draft: Decodable, Sendable {
    struct Plan: Decodable { let id: Int }
    struct Day: Decodable {
        struct Slot: Decodable {
            struct Place: Decodable { let id: Int; let name: String }
            let business: Place
        }
        let date: String
        let slots: [Slot]
    }
    let plan: Plan
    let days: [Day]
}

struct TripRequest: Encodable, Sendable {
    let destination = "Tagaytay City"
    let startDate, endDate: String
    let budgetMax: Int?
    let partySize: Int
    let interests: [String]?
}

struct TravelAPI: Sendable {
    private let base: URL
    private let token: String

    init(apiBase: String, token: String) throws {
        guard let url = URL(string: apiBase), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil, url.fragment == nil, url.query == nil else {
            throw AssistantFailure.invalidRequest
        }
        guard !token.isEmpty else { throw AssistantFailure.unauthorized }
        self.base = url
        self.token = token
    }

    private func request<T: Decodable>(_ path: String, query: [String: String] = [:],
                                       body: Data? = nil) async throws -> T {
        guard var parts = URLComponents(url: base.appendingPathComponent(path), resolvingAgainstBaseURL: false)
        else { throw AssistantFailure.invalidRequest }
        if !query.isEmpty { parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
        guard let url = parts.url else { throw AssistantFailure.invalidRequest }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.httpMethod = body == nil ? "GET" : "POST"
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await URLSession.shared.data(for: req)
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200, 201: return try JSONDecoder().decode(T.self, from: data)
        case 401, 403: throw AssistantFailure.unauthorized
        case 400: throw AssistantFailure.invalidRequest
        case 422 where path == "travel_plan/generate": throw AssistantFailure.notEnoughPlaces
        default: throw AssistantFailure.tool
        }
    }

    func search(query: String?, category: String?, maxPrice: Int?) async throws -> [Business] {
        struct Results: Decodable { let items: [Business] }
        var filters = ["page": "1", "pageSize": "8"]
        filters["search"] = query
        filters["category"] = category
        filters["maxPrice"] = maxPrice.map(String.init)
        let results: Results = try await request("business/businesses", query: filters)
        return Array(results.items.filter(\.isPublic).prefix(8))
    }

    /// Every public Business (the city has ~50), for fast on-device matching.
    func directory() async throws -> [Business] {
        struct Page: Decodable { let items: [Business]; let hasNext: Bool? }
        var all: [Business] = []
        for page in 1...5 {
            let p: Page = try await request("business/businesses", query: ["page": String(page), "pageSize": "100"])
            all += p.items.filter(\.isPublic)
            if p.hasNext != true { break }
        }
        return all
    }

    func business(_ id: Int) async throws -> Business {
        guard id > 0 else { throw AssistantFailure.invalidRequest }
        let item: Business = try await request("business/fetch_business/\(id)")
        guard item.id == id, item.isPublic else { throw AssistantFailure.tool }
        return item
    }

    func generate(_ trip: TripRequest) async throws -> Draft {
        let draft: Draft = try await request("travel_plan/generate", body: JSONEncoder().encode(trip))
        guard draft.plan.id > 0, !draft.days.isEmpty,
              draft.days.allSatisfy({ $0.slots.allSatisfy { $0.business.id > 0 } }) else {
            throw AssistantFailure.tool
        }
        return draft
    }

    // The single-plan endpoint doesn't establish membership. Check the Traveler's Drafts.
    func draftName(id: Int, date: String) async throws -> String {
        struct Plans: Decodable {
            struct Plan: Decodable { let id: Int; let name: String; let start_date, end_date: String? }
            struct Pagination: Decodable { let hasNext: Bool }
            let data: [Plan]
            let pagination: Pagination
        }
        guard id > 0, date.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        else { throw AssistantFailure.invalidRequest }
        var page = 1
        while true {
            let plans: Plans = try await request("travel_plan/plans", query: ["page": String(page), "pageSize": "50"])
            if let plan = plans.data.first(where: { $0.id == id }) {
                if let start = plan.start_date, date < String(start.prefix(10)) { throw AssistantFailure.invalidRequest }
                if let end = plan.end_date, date > String(end.prefix(10)) { throw AssistantFailure.invalidRequest }
                return plan.name
            }
            guard plans.pagination.hasNext, !plans.data.isEmpty else { throw AssistantFailure.tripUnavailable }
            page += 1
        }
    }

    func add(planId: Int, business: Business, date: String) async throws {
        struct Activity: Codable {
            let travel_plan_id, business_id: Int
            let target_date, name: String
            let location: String?
        }
        let activity = Activity(travel_plan_id: planId, business_id: business.id, target_date: date,
                                name: business.name, location: business.location.address)
        let saved: Activity = try await request("travel_plan/create_activity", body: JSONEncoder().encode(activity))
        guard saved.travel_plan_id == planId, saved.business_id == business.id else { throw AssistantFailure.tool }
    }
}
