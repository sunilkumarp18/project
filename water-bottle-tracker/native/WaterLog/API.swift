import Foundation

/// One day of the user's log, exactly as `/api/shortcut/today` and
/// `/api/shortcut/log` return it.
struct TodayResponse: Decodable, Equatable {
    let day: String
    let count: Int
    let goal: Int
    let glassMl: Int
    let volumeMl: Int

    enum CodingKeys: String, CodingKey {
        case day
        case count
        case goal
        case glassMl = "glass_ml"
        case volumeMl = "volume_ml"
    }
}

enum WaterAPIError: LocalizedError {
    case missingToken
    case badBaseURL
    case invalidToken
    case server(status: Int)
    case network(String)
    case decoding(String)

    var errorDescription: String? {
        switch self {
        case .missingToken:
            return "Add your shortcut token in Settings."
        case .badBaseURL:
            return "The server address isn't a valid URL."
        case .invalidToken:
            return "The server rejected the token. Check it in Settings."
        case .server(let status):
            return "The server returned an error (HTTP \(status))."
        case .network(let message):
            return "Couldn't reach the server: \(message)"
        case .decoding(let message):
            return "Unexpected reply from the server: \(message)"
        }
    }
}

/// Small client for the read/increment endpoints. Every call passes the
/// shortcut token as a query parameter; no cookies or headers are involved.
enum WaterAPI {
    static let defaultBaseURL = "https://water-log-280qow.freebuff.site"

    static func today(baseURL: String, token: String) async throws -> TodayResponse {
        try await send(baseURL: baseURL, token: token, path: "/api/shortcut/today", method: "GET")
    }

    /// Adds one 350 ml glass to today's count.
    static func logGlass(baseURL: String, token: String) async throws -> TodayResponse {
        try await send(baseURL: baseURL, token: token, path: "/api/shortcut/log", method: "POST")
    }

    private static func send(
        baseURL: String,
        token: String,
        path: String,
        method: String
    ) async throws -> TodayResponse {
        let trimmedToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedToken.isEmpty else { throw WaterAPIError.missingToken }

        let trimmedBase = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard var components = URLComponents(string: trimmedBase) else {
            throw WaterAPIError.badBaseURL
        }

        // Keep any path the user typed, but never double the slash before ours.
        let basePath = components.path.hasSuffix("/")
            ? String(components.path.dropLast())
            : components.path
        components.path = basePath + path
        components.queryItems = [URLQueryItem(name: "token", value: trimmedToken)]

        guard let url = components.url else { throw WaterAPIError.badBaseURL }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 20
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Accept")

        if method == "POST" {
            // The endpoint takes no body; an empty one keeps some proxies happy.
            request.httpBody = Data()
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw WaterAPIError.network(error.localizedDescription)
        }

        guard let http = response as? HTTPURLResponse else {
            throw WaterAPIError.network("The server sent no HTTP response.")
        }

        switch http.statusCode {
        case 200...299:
            do {
                return try JSONDecoder().decode(TodayResponse.self, from: data)
            } catch {
                throw WaterAPIError.decoding(error.localizedDescription)
            }
        case 401:
            throw WaterAPIError.invalidToken
        default:
            throw WaterAPIError.server(status: http.statusCode)
        }
    }
}
