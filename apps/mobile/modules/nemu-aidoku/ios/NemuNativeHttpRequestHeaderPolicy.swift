import Foundation

/// Bounds and canonicalizes source-authored request headers before Foundation
/// sees them. Aidoku sources are untrusted packages, so malformed headers must
/// fail with a stable error instead of reaching URLSession or allocating an
/// unbounded native header block.
enum NemuNativeHttpRequestHeaderPolicy {
  static let maxHeaderCount = 128
  static let maxHeaderNameCharacters = 256
  static let maxHeaderValueCharacters = 16 * 1024
  static let maxHeaderValueWireBytes = 16 * 1024
  static let maxTotalHeaderWireBytes = 64 * 1024

  private static let tokenCharacters = Set(
    "!#$%&'*+-.^_`|~0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
  )

  static func normalize(_ headers: [String: String]) throws -> [String: String] {
    guard headers.count <= maxHeaderCount else {
      throw PolicyError("Native HTTP request has too many headers.")
    }

    var totalWireBytes = 0
    var normalized: [String: String] = [:]
    var normalizedNames = Set<String>()
    normalized.reserveCapacity(headers.count)
    normalizedNames.reserveCapacity(headers.count)
    for (rawName, rawValue) in headers {
      // Retain the bridge's historical behavior for an empty property name.
      if rawName.allSatisfy(\.isWhitespace) { continue }
      guard
        rawName.utf16.count <= maxHeaderNameCharacters,
        rawName.allSatisfy({ tokenCharacters.contains($0) })
      else {
        throw PolicyError("Native HTTP request has an invalid header name.")
      }
      let normalizedName = rawName.lowercased()
      guard normalizedNames.insert(normalizedName).inserted else {
        throw PolicyError("Native HTTP request has duplicate header names.")
      }
      guard rawValue.utf16.count <= maxHeaderValueCharacters else {
        throw PolicyError("Native HTTP request has an oversized header value.")
      }

      let value = try normalizeURLValue(normalizedName: normalizedName, value: rawValue)
      guard isPrintableASCII(value) else {
        throw PolicyError(
          "Native HTTP request header values must use printable ASCII."
        )
      }
      let valueWireBytes = value.utf8.count
      guard valueWireBytes <= maxHeaderValueWireBytes else {
        throw PolicyError("Native HTTP request has an oversized header value.")
      }
      // Header names and normalized values are ASCII at this point, so UTF-8
      // length is the exact HTTP/1 field-content byte length. Rechecking after
      // URL canonicalization prevents percent-encoding from expanding a small
      // Unicode input past the advertised per-value bound.
      totalWireBytes += rawName.utf8.count + valueWireBytes
      guard totalWireBytes <= maxTotalHeaderWireBytes else {
        throw PolicyError("Native HTTP request headers exceed the safety limit.")
      }
      // Sources never control Nemu's loopback-proxy credential. Validate and
      // count the field first so the reserved name cannot bypass bounds or
      // case-folded duplicate rejection.
      if normalizedName == "proxy-authorization" { continue }
      normalized[rawName] = value
    }
    return normalized
  }

  /// True when `headers` already names a User-Agent, in any casing.
  static func hasUserAgent(_ headers: [String: String]) -> Bool {
    headers.keys.contains { $0.caseInsensitiveCompare("User-Agent") == .orderedSame }
  }

  /// `headers` with `userAgent` added when they name none; a User-Agent the
  /// caller (a source) chose is never replaced.
  static func ensuringUserAgent(
    _ headers: [String: String],
    _ userAgent: String
  ) -> [String: String] {
    guard !hasUserAgent(headers) else { return headers }
    var output = headers
    output["User-Agent"] = userAgent
    return output
  }

  /// The headers a source-owned image request (a cover, a page, a rewritten
  /// `modify_image_request` result) is fetched with once native has merged the
  /// source's stored cookies into `decorated`.
  ///
  /// When the jar contributed a cookie — the `Cookie` value differs from the
  /// one the source itself supplied (`sourceCookie`) — the request now carries
  /// the source's session, `cf_clearance` included, and a clearance is only
  /// honoured next to the User-Agent that solved it: the source's own, else
  /// `sourceUserAgent`. When the jar contributed nothing, the headers are left
  /// exactly as the source produced them: a User-Agent there would change the
  /// image's cache key (headers are part of it) and buy nothing. Mirrored by
  /// the Kotlin policy of the same name.
  static func sourceImageHeaders(
    _ decorated: [String: String],
    sourceCookie: String?,
    sourceUserAgent: String
  ) -> [String: String] {
    let cookie = decorated.first {
      $0.key.caseInsensitiveCompare("Cookie") == .orderedSame
    }?.value
    guard let cookie, cookie != sourceCookie else { return decorated }
    return ensuringUserAgent(decorated, sourceUserAgent)
  }

  /// The User-Agent native adds to a request that names none, or nil.
  ///
  /// A request with a cookie scope is a source's, and goes out with only the
  /// headers the source and the Aidoku runtime gave it (as in Aidoku): the
  /// runtime adds its browser UA itself where one is needed (a host that
  /// challenged, image requests), and an API that turns browser UAs away
  /// (MangaDex's auth server) sees the HTTP client's own. Unscoped traffic
  /// (registry, sync, OCR, metadata) keeps the platform browser's UA.
  /// Mirrored by the Kotlin policy of the same name.
  static func fallbackUserAgent(
    cookieScope: String?,
    platformDefault: String
  ) -> String? {
    let scope = cookieScope?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return scope.isEmpty ? platformDefault : nil
  }

  /// The User-Agent a source's request must carry once its stored cookies are
  /// attached, or nil to leave the request alone.
  ///
  /// A `cf_clearance` is only honoured next to the User-Agent that solved the
  /// challenge. A source that names its own UA was solved with that one and
  /// sends it itself; otherwise the solver presented `solverUserAgent`. The
  /// runtime's own memory of a challenged host cannot be relied on here: the
  /// sandbox loads the source afresh for every operation, so a retry after a
  /// solve went out with the clearance and the HTTP client's UA, was challenged
  /// again, and the solve looped. The Kotlin twin of this rule is
  /// `NemuCloudflareUserAgentBindings`.
  static func clearanceUserAgent(
    cookieHeader: String?,
    requestUserAgent: String?,
    solverUserAgent: String
  ) -> String? {
    guard requestUserAgent == nil, let cookieHeader else { return nil }
    let carriesClearance = cookieHeader.split(separator: ";").contains { pair in
      let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
      return parts.count == 2
        && parts[0].trimmingCharacters(in: .whitespaces) == "cf_clearance"
        && !parts[1].trimmingCharacters(in: .whitespaces).isEmpty
    }
    return carriesClearance ? solverUserAgent : nil
  }

  static func apply(
    _ headers: [String: String],
    to request: inout URLRequest
  ) throws {
    for (name, value) in try normalize(headers) {
      request.setValue(value, forHTTPHeaderField: name)
    }
  }

  private static func normalizeURLValue(
    normalizedName: String,
    value: String
  ) throws -> String {
    if isPrintableASCII(value) { return value }
    guard
      normalizedName == "referer" || normalizedName == "referrer" || normalizedName == "origin"
    else {
      return value
    }
    guard
      let url = URL(string: value),
      let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https",
      url.host?.isEmpty == false,
      isPrintableASCII(url.absoluteString)
    else {
      throw PolicyError("Native HTTP request has an invalid URL header.")
    }
    return url.absoluteString
  }

  private static func isPrintableASCII(_ value: String) -> Bool {
    value.unicodeScalars.allSatisfy {
      $0.value == 0x09 || (0x20...0x7e).contains($0.value)
    }
  }

  private struct PolicyError: LocalizedError {
    let errorDescription: String?

    init(_ description: String) {
      errorDescription = description
    }
  }
}
