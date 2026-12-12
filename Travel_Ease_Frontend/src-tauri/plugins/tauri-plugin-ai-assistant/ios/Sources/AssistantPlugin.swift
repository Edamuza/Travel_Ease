import Foundation
import Tauri
import UIKit
#if canImport(FoundationModels)
import FoundationModels
#endif

private struct AskRequest: Decodable {
    struct History: Decodable {
        let prompt, text: String
    }
    let prompt, apiBase, token: String
    let history: [History]?

    // Only the previous question is kept, so follow-ups like "for 2, Dec 19 to 20" still make sense.
    var input: String {
        guard let last = history?.last else { return prompt }
        return "Earlier request: \(last.prompt.prefix(240))\nCurrent request: \(prompt)"
    }
}

private struct WarmRequest: Decodable {
    let apiBase: String?
    let token: String?
}

private func unavailableReason() -> AssistantFailure? {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
        switch SystemLanguageModel.default.availability {
        case .available: return nil
        case .unavailable(.deviceNotEligible): return .deviceNotEligible
        case .unavailable(.appleIntelligenceNotEnabled): return .appleIntelligenceNotEnabled
        case .unavailable(.modelNotReady): return .modelNotReady
        case .unavailable: return .unavailable
        @unknown default: return .unavailable
        }
    }
    #endif
    return .unsupported
}

private func failure(_ error: Error) -> AssistantFailure {
    if let known = error as? AssistantFailure { return known }
    if error is URLError { return .network }
    if error is DecodingError { return .tool }
    return .generation
}

private func ms(since start: Date) -> Int { Int(Date().timeIntervalSince(start) * 1000) }

final class AssistantPlugin: Plugin {
    @objc public func availability(_ invoke: Invoke) {
        let reason = unavailableReason()
        invoke.resolve(["available": reason == nil, "reason": reason?.rawValue ?? NSNull()] as JsonObject)
        guard reason == nil else { return }
        // Load the model and the Business directory before the first question.
        let warm = try? invoke.parseArgs(WarmRequest.self)
        Task { @MainActor in
            #if canImport(FoundationModels)
            if #available(iOS 26.0, *) { Warm.prepare() }
            #endif
            if let base = warm?.apiBase, let token = warm?.token, let api = try? TravelAPI(apiBase: base, token: token) {
                _ = try? await Directory.shared.all(api)
            }
        }
    }

    @objc public func ask(_ invoke: Invoke) {
        Task { @MainActor in
            let start = Date()
            do {
                let args = try invoke.parseArgs(AskRequest.self)
                guard !args.prompt.isEmpty, args.prompt.count <= 1000 else { throw AssistantFailure.invalidRequest }
                let api = try TravelAPI(apiBase: args.apiBase, token: args.token)
                // Start the directory fetch while the model reads the request.
                let directory = Task { try await Directory.shared.all(api) }
                let intent = await read(args.input, prompt: args.prompt)
                NSLog("[TEAI] intent in %d ms: %@", ms(since: start), String(describing: intent))
                let reply: Reply
                if intent.wantsTrip {
                    reply = try await plan(intent, api: api, invoke: invoke)
                } else {
                    let (items, relaxed) = pick(try await directory.value, place: intent.place,
                                                keyword: intent.keyword, maxPrice: intent.maxPrice)
                    reply = Reply(text: describe(items, place: intent.place, maxPrice: intent.maxPrice, relaxedPrice: relaxed),
                                  businessIds: items.map(\.id), planId: nil)
                }
                NSLog("[TEAI] reply in %d ms", ms(since: start))
                invoke.resolve(reply)
            } catch {
                NSLog("[TEAI] ask failed: %@", String(reflecting: error))
                let code = failure(error).rawValue
                invoke.reject(code, code: code)
            }
            #if canImport(FoundationModels)
            if #available(iOS 26.0, *) { Warm.prepare() }
            #endif
        }
    }

    @MainActor
    private func confirm(_ action: String, _ summary: String, invoke: Invoke) async throws {
        guard let controller = invoke.presentingViewController(), !(controller is UIAlertController)
        else { throw AssistantFailure.cancelled }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let alert = UIAlertController(title: action + "?", message: summary, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                continuation.resume(throwing: AssistantFailure.cancelled)
            })
            alert.addAction(UIAlertAction(title: action, style: .default) { _ in continuation.resume() })
            controller.present(alert, animated: true)
        }
    }

    @MainActor
    private func plan(_ intent: ReadIntent, api: TravelAPI, invoke: Invoke) async throws -> Reply {
        guard let startDate = intent.startDate, let endDate = intent.endDate else {
            return Reply(text: "Happy to plan it. Which dates? For example: “Dec 19 to 20 for 2, ₱3,000 a day”.",
                         businessIds: [], planId: nil)
        }
        let party = intent.partySize ?? 2
        let budget = intent.budgetPerDay.map { "\n₱\($0) per person per day" } ?? ""
        try await confirm("Create draft", "Tagaytay City · \(party) traveling\n\(startDate) to \(endDate)\(budget)", invoke: invoke)
        let draft = try await api.generate(TripRequest(startDate: startDate, endDate: endDate, budgetMax: intent.budgetPerDay,
                                                       partySize: party, interests: intent.interests))
        var ids: [Int] = []
        for day in draft.days { for slot in day.slots where !ids.contains(slot.business.id) { ids.append(slot.business.id) } }
        return Reply(text: "Your \(draft.days.count)-day Tagaytay draft is ready. Open the trip to review each day.",
                     businessIds: Array(ids.prefix(8)), planId: draft.plan.id)
    }
}

/// What the request asks for, in plain values our code can act on.
struct ReadIntent: CustomStringConvertible {
    var wantsTrip = false
    var place: PlaceType = .any
    var keyword: String?
    var maxPrice: Int?
    var startDate: String?
    var endDate: String?
    var partySize: Int?
    var budgetPerDay: Int?
    var interests: [String]?

    var description: String {
        "trip=\(wantsTrip) place=\(place.rawValue) keyword=\(keyword ?? "-") max=\(maxPrice ?? 0) dates=\(startDate ?? "-")..\(endDate ?? "-") party=\(partySize ?? 0)"
    }

    static func heuristic(_ prompt: String) -> ReadIntent {
        let t = prompt.lowercased()
        var r = ReadIntent()
        r.wantsTrip = ["trip", "weekend", "itinerary", "plan", "days"].contains(where: t.contains)
        r.place = PlaceType.guess(prompt)
        r.maxPrice = PlaceType.guessPrice(prompt)
        r.budgetPerDay = r.wantsTrip ? r.maxPrice : nil
        return r
    }
}

private func validDate(_ s: String) -> String? {
    s.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil ? s : nil
}

/// One guided generation with a short deadline; falls back to keyword reading.
@MainActor
private func read(_ input: String, prompt: String) async -> ReadIntent {
    let fallback = ReadIntent.heuristic(prompt)
    #if canImport(FoundationModels)
    if #available(iOS 26.0, *) {
        let session = Warm.take()
        let once = Once()
        return await withCheckedContinuation { (done: CheckedContinuation<ReadIntent, Never>) in
            let work = Task { @MainActor in
                do {
                    let response = try await session.respond(to: input, generating: Intent.self,
                                                            options: GenerationOptions(sampling: .greedy))
                    let i = response.content
                    var r = ReadIntent()
                    r.wantsTrip = i.kind == .planTrip
                    r.place = i.place.placeType == .any ? fallback.place : i.place.placeType
                    r.keyword = i.keyword.isEmpty ? nil : i.keyword
                    r.maxPrice = i.maxPrice > 0 ? i.maxPrice : fallback.maxPrice
                    r.startDate = validDate(i.startDate)
                    r.endDate = validDate(i.endDate)
                    r.partySize = (1...50).contains(i.partySize) ? i.partySize : nil
                    r.budgetPerDay = i.budgetPerDay > 0 ? i.budgetPerDay : (r.wantsTrip ? r.maxPrice : nil)
                    let interests = i.interests.map { String(describing: $0) }
                    r.interests = interests.isEmpty ? nil : Array(Set(interests)).sorted()
                    if await once.claim() { done.resume(returning: r) }
                } catch {
                    NSLog("[TEAI] intent failed: %@", String(reflecting: error))
                    if await once.claim() { done.resume(returning: fallback) }
                }
            }
            Task {
                try? await Task.sleep(nanoseconds: 8_000_000_000)
                guard await once.claim() else { return }
                work.cancel()
                NSLog("[TEAI] intent timed out; using keywords")
                done.resume(returning: fallback)
            }
        }
    }
    #endif
    return fallback
}

private actor Once {
    private var used = false
    func claim() -> Bool {
        if used { return false }
        used = true
        return true
    }
}

@_cdecl("init_plugin_ai_assistant")
public func initPlugin() -> Plugin { AssistantPlugin() }
