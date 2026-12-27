import Foundation
import Network
#if canImport(UIKit)
import UIKit
#endif

private let nemuNativeProxyHeaderLimit = 64 * 1024
private let nemuNativeProxySetupTimeoutSeconds = 12.0

/// Sizing rule for the loopback proxy listener's `newConnectionLimit`.
///
/// `NWListener.newConnectionLimit` is a *budget*, not a concurrency cap: the
/// Network framework decrements it by one for every connection it delivers and
/// never restores it on close ("When the value becomes 0, new connection
/// handlers will no longer be invoked until nw_listener_set_new_connection_limit
/// is invoked with a value that is greater than 0" — Network/listener.h).
/// Setting it once to 64 therefore let the process accept 64 proxy
/// connections in total. Every source request after that hung until the 30 s
/// URLSession deadline ("Request timed out.") for every source, until the app
/// was relaunched — cancelled and timed-out requests, which tear their tunnel
/// down, and plain-HTTP requests (one connection each) spent it fastest.
///
/// The proxy now re-derives the limit from the live connection count after
/// every accept and every close, so 64 stays a cap on *concurrent* tunnels.
enum NemuNativeHttpProxyConnectionBudget {
  static let maxLiveConnections = 64

  static func newConnectionLimit(
    liveConnections: Int,
    maxLiveConnections: Int = maxLiveConnections
  ) -> Int {
    return max(0, maxLiveConnections - max(0, liveConnections))
  }
}

enum NemuNativeHttpProxyRequestError: Error {
  case incomplete
  case invalid
  case unauthorized
  case unsupported
}

/**
 * One authenticated request accepted by Nemu's process-local HTTP proxy.
 *
 * iOS 18+ uses an HTTP CONNECT ProxyConfiguration for every TCP origin. The
 * proxy dictionary of iOS 16 and 17 uses CONNECT for HTTPS and absolute-form
 * HTTP requests, so both forms are parsed. Plain HTTP is deliberately made
 * single-request (`Connection: close`) to ensure every destination is resolved
 * and pinned independently.
 */
struct NemuNativeHttpProxyRequest {
  let host: String
  let port: UInt16
  let isTunnel: Bool
  let upstreamPreamble: Data
  let trailingData: Data
  /// The source scope whose per-scope proxy credential authenticated this
  /// request, or nil for the shared (public-destinations-only) credential.
  var scope: String? = nil

  static func parse(
    _ data: Data,
    expectedBasicToken: String,
    scopeForToken: ((String) -> String?)? = nil
  ) throws -> NemuNativeHttpProxyRequest {
    let separator = Data([13, 10, 13, 10])
    guard let separatorRange = data.range(of: separator) else {
      throw NemuNativeHttpProxyRequestError.incomplete
    }
    guard separatorRange.lowerBound <= nemuNativeProxyHeaderLimit else {
      throw NemuNativeHttpProxyRequestError.invalid
    }

    let headerData = data.subdata(in: data.startIndex..<separatorRange.lowerBound)
    guard let header = String(data: headerData, encoding: .isoLatin1) else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    let lines = header.components(separatedBy: "\r\n")
    guard let requestLine = lines.first, !requestLine.isEmpty else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    let requestParts = requestLine.split(
      separator: " ",
      maxSplits: 2,
      omittingEmptySubsequences: true
    )
    guard requestParts.count == 3 else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    let method = String(requestParts[0])
    let target = String(requestParts[1])
    let version = String(requestParts[2])
    guard
      isValidMethod(method),
      version == "HTTP/1.1" || version == "HTTP/1.0"
    else {
      throw NemuNativeHttpProxyRequestError.invalid
    }

    var headers: [(name: String, value: String)] = []
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":") else {
        throw NemuNativeHttpProxyRequestError.invalid
      }
      let name = line[..<colon].trimmingCharacters(in: .whitespaces)
      let value = line[line.index(after: colon)...]
        .trimmingCharacters(in: .whitespaces)
      guard isValidHeaderName(name), !containsForbiddenHeaderValueByte(value) else {
        throw NemuNativeHttpProxyRequestError.invalid
      }
      headers.append((name, value))
    }

    let credentials = headers.filter {
      $0.name.caseInsensitiveCompare("Proxy-Authorization") == .orderedSame
    }
    guard credentials.count == 1 else {
      throw NemuNativeHttpProxyRequestError.unauthorized
    }
    let authorizationParts = credentials[0].value.split(
      maxSplits: 1,
      omittingEmptySubsequences: true,
      whereSeparator: { $0 == " " || $0 == "\t" }
    )
    guard
      authorizationParts.count == 2,
      authorizationParts[0].caseInsensitiveCompare("Basic") == .orderedSame
    else {
      throw NemuNativeHttpProxyRequestError.unauthorized
    }
    let presentedToken = String(authorizationParts[1])
    var requestScope: String? = nil
    if !constantTimeEqual(presentedToken, expectedBasicToken) {
      guard let scope = scopeForToken?(presentedToken) else {
        throw NemuNativeHttpProxyRequestError.unauthorized
      }
      requestScope = scope
    }

    let trailing = data.subdata(in: separatorRange.upperBound..<data.endIndex)
    if method.caseInsensitiveCompare("CONNECT") == .orderedSame {
      let endpoint = try parseConnectTarget(target)
      return NemuNativeHttpProxyRequest(
        host: endpoint.host,
        port: endpoint.port,
        isTunnel: true,
        upstreamPreamble: Data(),
        trailingData: trailing,
        scope: requestScope
      )
    }

    guard let components = URLComponents(string: target) else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    guard
      components.scheme?.lowercased() == "http",
      let host = components.host,
      !host.isEmpty,
      components.user == nil,
      components.password == nil,
      components.fragment == nil
    else {
      throw NemuNativeHttpProxyRequestError.unsupported
    }
    let portValue = components.port ?? 80
    guard (1...65_535).contains(portValue) else {
      throw NemuNativeHttpProxyRequestError.invalid
    }

    var originTarget = components.percentEncodedPath
    if originTarget.isEmpty { originTarget = "/" }
    if let query = components.percentEncodedQuery {
      originTarget += "?\(query)"
    }
    let hostHeader = canonicalHostHeader(host: host, port: portValue, defaultPort: 80)
    var forwarded = ["\(method) \(originTarget) \(version)", "Host: \(hostHeader)"]
    let removedHeaders = [
      "Connection",
      "Host",
      "Keep-Alive",
      "Proxy-Authenticate",
      "Proxy-Authorization",
      "Proxy-Connection",
      "TE",
      "Trailer",
      "Upgrade",
    ]
    for header in headers where !removedHeaders.contains(where: {
      $0.caseInsensitiveCompare(header.name) == .orderedSame
    }) {
      forwarded.append("\(header.name): \(header.value)")
    }
    forwarded.append("Connection: close")
    forwarded.append("")
    forwarded.append("")
    guard let preamble = forwarded.joined(separator: "\r\n").data(using: .isoLatin1) else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    return NemuNativeHttpProxyRequest(
      host: host,
      port: UInt16(portValue),
      isTunnel: false,
      upstreamPreamble: preamble,
      trailingData: trailing,
      scope: requestScope
    )
  }

  private static func parseConnectTarget(_ target: String) throws -> (host: String, port: UInt16) {
    guard let components = URLComponents(string: "https://\(target)") else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    guard
      let host = components.host,
      !host.isEmpty,
      let port = components.port,
      (1...65_535).contains(port),
      components.user == nil,
      components.password == nil,
      components.path.isEmpty,
      components.query == nil,
      components.fragment == nil
    else {
      throw NemuNativeHttpProxyRequestError.invalid
    }
    return (host, UInt16(port))
  }

  private static func canonicalHostHeader(
    host: String,
    port: Int,
    defaultPort: Int
  ) -> String {
    let bracketed = host.contains(":") ? "[\(host)]" : host
    return port == defaultPort ? bracketed : "\(bracketed):\(port)"
  }

  private static func isValidMethod(_ value: String) -> Bool {
    guard !value.isEmpty else { return false }
    let separators = CharacterSet(charactersIn: "()<>@,;:\\\"/[]?={} \t")
    return value.unicodeScalars.allSatisfy {
      $0.value > 0x20 && $0.value < 0x7f && !separators.contains($0)
    }
  }

  private static func isValidHeaderName(_ value: String) -> Bool {
    return isValidMethod(value)
  }

  private static func containsForbiddenHeaderValueByte(_ value: String) -> Bool {
    return value.unicodeScalars.contains {
      $0.value == 0 || $0.value == 10 || $0.value == 13 ||
        ($0.value < 0x20 && $0.value != 9) || $0.value == 0x7f
    }
  }

  private static func constantTimeEqual(_ lhs: String, _ rhs: String) -> Bool {
    let lhsBytes = Array(lhs.utf8)
    let rhsBytes = Array(rhs.utf8)
    var difference = lhsBytes.count ^ rhsBytes.count
    let length = max(lhsBytes.count, rhsBytes.count)
    for index in 0..<length {
      let left = index < lhsBytes.count ? lhsBytes[index] : 0
      let right = index < rhsBytes.count ? rhsBytes[index] : 0
      difference |= Int(left ^ right)
    }
    return difference == 0
  }
}

/// A callback that runs at most once. Only touched on the proxy queue.
private final class NemuNativeHttpProxyOnce: @unchecked Sendable {
  private var callback: ((UInt16?) -> Void)?
  private var claimed = false

  init(_ callback: ((UInt16?) -> Void)?) { self.callback = callback }

  func fire(_ port: UInt16?) {
    let pending = callback
    callback = nil
    pending?(port)
  }

  func claim() -> Bool {
    guard !claimed else { return false }
    claimed = true
    return true
  }
}

private final class NemuNativeHttpProxyReadyLatch: @unchecked Sendable {
  private let lock = NSLock()
  private let semaphore = DispatchSemaphore(value: 0)
  private var result: UInt16?
  private var resolved = false

  func resolve(_ port: UInt16?) {
    lock.lock()
    guard !resolved else {
      lock.unlock()
      return
    }
    resolved = true
    result = port
    lock.unlock()
    semaphore.signal()
  }

  func wait() -> UInt16? {
    guard semaphore.wait(timeout: .now() + 3) == .success else { return nil }
    lock.lock()
    defer { lock.unlock() }
    return result
  }
}

/**
 * Process-local authenticated proxy used by every untrusted-source URLSession.
 * It binds only IPv4 loopback, validates all answers for each requested host,
 * and hands NWConnection an IP-address endpoint rather than a hostname. Packet
 * tunnel VPNs (including a Tailscale exit node) remain below these sockets.
 */
final class NemuNativeHttpLoopbackProxy: @unchecked Sendable {
  static let shared = NemuNativeHttpLoopbackProxy()

  let username = "nemu"
  let password: String
  private(set) var port: UInt16?

  private let queue: DispatchQueue = {
    let queue = DispatchQueue(label: "pm.nemu.native-http-loopback-proxy")
    queue.setSpecific(key: NemuNativeHttpLoopbackProxy.queueKey, value: true)
    return queue
  }()
  private let resolverQueue = DispatchQueue(
    label: "pm.nemu.native-http-loopback-proxy.resolver",
    qos: .utility,
    attributes: .concurrent
  )
  private var listener: NWListener?
  private var connections: [UUID: NemuNativeHttpProxyConnection] = [:]

  // Listener lifecycle. iOS reclaims the listening socket of a suspended app
  // (the listener then reports `.failed`/`.cancelled`, or silently stops
  // accepting), and nothing used to create a new one: every later source
  // request failed with "Could not connect to the server" until relaunch.
  // The listener is now restarted on failure and re-validated on every
  // foreground transition, on the same port when possible (each URLSession
  // configuration and the peer validation pin it). `stateLock` guards the
  // fields below, which request threads read through `waitUntilReady`.
  private let stateLock = NSCondition()
  private var isReady = false
  private var isStarting = false
  private var restartAttempts = 0
  /// Bumped whenever the listener comes up on a different port, so session
  /// contexts built for the old port are rebuilt (`NemuSyncHttpCoordinator`).
  private(set) var portGeneration = 0
  private static let maxRestartBackoffSeconds = 2.0
  private var lifecycleObservers: [NSObjectProtocol] = []

  private init() {
    password = UUID().uuidString.replacingOccurrences(of: "-", with: "") +
      UUID().uuidString.replacingOccurrences(of: "-", with: "")
    port = nil
    listener = nil

    let latch = NemuNativeHttpProxyReadyLatch()
    queue.sync {
      self.startListener(preferredPort: nil) { port in latch.resolve(port) }
    }
    _ = latch.wait()
    observeLifecycle()
  }

  /// Creates and starts a listener. Runs on `queue`. `onSettled` gets the
  /// bound port (or nil on failure) once, for the initial synchronous start.
  private func startListener(
    preferredPort: UInt16?,
    onSettled: ((UInt16?) -> Void)? = nil
  ) {
    dispatchPrecondition(condition: .onQueue(queue))
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(
      host: .ipv4(.loopback),
      port: .any
    )
    parameters.allowLocalEndpointReuse = true
    let created: NWListener
    if
      let preferredPort,
      let endpointPort = NWEndpoint.Port(rawValue: preferredPort),
      let samePort = try? NWListener(using: parameters, on: endpointPort)
    {
      created = samePort
    } else if let anyPort = try? NWListener(using: parameters, on: .any) {
      created = anyPort
    } else {
      setReady(false)
      onSettled?(nil)
      scheduleRestart()
      return
    }
    // A budget, not a cap: see `NemuNativeHttpProxyConnectionBudget`. It is
    // re-derived from the live count on every accept and close below.
    created.newConnectionLimit = NemuNativeHttpProxyConnectionBudget
      .newConnectionLimit(liveConnections: connections.count)
    listener = created
    stateLock.lock()
    isStarting = true
    stateLock.unlock()
    let settled = NemuNativeHttpProxyOnce(onSettled)
    created.stateUpdateHandler = { [weak self, weak created] state in
      guard let self, let created else { return }
      dispatchPrecondition(condition: .onQueue(self.queue))
      // A replaced listener's late callbacks must not touch the live one.
      guard self.listener === created else { return }
      switch state {
      case .ready:
        let boundPort = created.port?.rawValue
        if let boundPort, boundPort != self.port {
          self.port = boundPort
          self.bumpPortGeneration()
        }
        self.restartAttempts = 0
        self.setReady(boundPort != nil)
        settled.fire(boundPort)
      case .failed, .cancelled:
        created.stateUpdateHandler = nil
        created.newConnectionHandler = nil
        if case .failed = state { created.cancel() }
        self.listener = nil
        self.setReady(false)
        settled.fire(nil)
        self.scheduleRestart()
      case .waiting:
        // Loopback has no path to wait for; treat it as a failure.
        created.stateUpdateHandler = nil
        created.newConnectionHandler = nil
        created.cancel()
        self.listener = nil
        self.setReady(false)
        settled.fire(nil)
        self.scheduleRestart()
      default:
        break
      }
    }
    created.newConnectionHandler = { [weak self] connection in
      self?.accept(connection)
    }
    created.start(queue: queue)
  }

  private func setReady(_ ready: Bool) {
    stateLock.lock()
    isReady = ready
    isStarting = false
    stateLock.broadcast()
    stateLock.unlock()
  }

  private func bumpPortGeneration() {
    stateLock.lock()
    portGeneration += 1
    stateLock.unlock()
  }

  /// Restarts after a short, growing backoff. Runs on `queue`.
  private func scheduleRestart() {
    dispatchPrecondition(condition: .onQueue(queue))
    stateLock.lock()
    isStarting = true
    stateLock.unlock()
    restartAttempts += 1
    let delay = min(
      Self.maxRestartBackoffSeconds,
      0.05 * pow(2.0, Double(min(restartAttempts, 6) - 1))
    )
    queue.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, self.listener == nil else { return }
      self.startListener(preferredPort: self.port)
    }
  }

  /// Replaces the listener now (foreground re-validation found it dead).
  private func restartNow() {
    dispatchPrecondition(condition: .onQueue(queue))
    if let current = listener {
      current.stateUpdateHandler = nil
      current.newConnectionHandler = nil
      current.cancel()
      listener = nil
    }
    setReady(false)
    restartAttempts = 0
    startListener(preferredPort: port)
  }

  /// Foreground re-validation: a listener that is not `.ready` is replaced;
  /// a `.ready` one is probed with a loopback connect, because a reclaimed
  /// socket does not always report a state change.
  func revalidate() {
    queue.async { [weak self] in
      guard let self else { return }
      guard let current = self.listener, case .ready = current.state, let port = self.port,
        let endpointPort = NWEndpoint.Port(rawValue: port)
      else {
        self.stateLock.lock()
        let starting = self.isStarting
        self.stateLock.unlock()
        // A listener coming up (or a restart already scheduled) is left alone.
        if !starting { self.restartNow() }
        return
      }
      let probe = NWConnection(
        host: .ipv4(.loopback),
        port: endpointPort,
        using: .tcp
      )
      let once = NemuNativeHttpProxyOnce(nil)
      let finish: (Bool) -> Void = { [weak self, weak current] alive in
        guard once.claim() else { return }
        probe.stateUpdateHandler = nil
        probe.cancel()
        guard let self, let current, self.listener === current else { return }
        if !alive { self.restartNow() }
      }
      probe.stateUpdateHandler = { state in
        switch state {
        case .ready: finish(true)
        case .failed, .waiting, .cancelled: finish(false)
        default: break
        }
      }
      probe.start(queue: self.queue)
      self.queue.asyncAfter(deadline: .now() + 1.5) { finish(false) }
    }
  }

  private func observeLifecycle() {
    #if canImport(UIKit)
    let center = NotificationCenter.default
    for name in [
      UIApplication.willEnterForegroundNotification,
      UIApplication.didBecomeActiveNotification,
    ] {
      lifecycleObservers.append(
        center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
          self?.revalidate()
        }
      )
    }
    #endif
  }

  /// Blocks the calling (request) thread until the listener is ready, for at
  /// most `timeout` seconds, so a request issued right after a foreground
  /// transition connects to the restarted listener instead of failing with
  /// "Could not connect to the server". Never waits on the proxy queue or the
  /// main thread. Returns the current port generation.
  @discardableResult
  func waitUntilReady(timeout: TimeInterval = 5) -> Int {
    let canWait = !Thread.isMainThread &&
      DispatchQueue.getSpecific(key: Self.queueKey) == nil
    stateLock.lock()
    defer { stateLock.unlock() }
    if !isReady && !isStarting {
      // Dead and nobody restarting it (should not happen): kick a restart.
      isStarting = true
      queue.async { [weak self] in
        guard let self, self.listener == nil else { return }
        self.restartNow()
      }
    }
    if canWait && !isReady {
      let deadline = Date().addingTimeInterval(timeout)
      while !isReady && stateLock.wait(until: deadline) {}
    }
    return portGeneration
  }

  private static let queueKey = DispatchSpecificKey<Bool>()

  var basicToken: String {
    Data("\(username):\(password)".utf8).base64EncodedString()
  }

  private let credentialLock = NSLock()
  private var scopeUsernames: [String: String] = [:]
  private var scopeByToken: [String: String] = [:]

  /// Per-source proxy credential. A scoped URLSession authenticates as an
  /// unguessable user bound to its source scope, so the proxy can tell whose
  /// request it is serving and apply that source's local-network grant (and
  /// nobody else's). Packages never see the credential: URLSession adds it.
  func credentials(
    forScope scope: String?
  ) -> (username: String, password: String) {
    guard
      let scope = scope?.trimmingCharacters(in: .whitespacesAndNewlines),
      !scope.isEmpty
    else {
      return (username, password)
    }
    credentialLock.lock()
    defer { credentialLock.unlock() }
    if let existing = scopeUsernames[scope] { return (existing, password) }
    let scopedUsername = "nemu-" + UUID().uuidString
      .replacingOccurrences(of: "-", with: "")
      .lowercased()
    scopeUsernames[scope] = scopedUsername
    scopeByToken[
      Data("\(scopedUsername):\(password)".utf8).base64EncodedString()
    ] = scope
    return (scopedUsername, password)
  }

  func basicToken(forScope scope: String?) -> String {
    let credential = credentials(forScope: scope)
    return Data("\(credential.username):\(credential.password)".utf8)
      .base64EncodedString()
  }

  fileprivate func scope(forToken token: String) -> String? {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    return scopeByToken[token]
  }

  /** Applies an explicit, no-failover proxy. A listener startup failure points
   * at the closed loopback port 1, failing source networking closed.
   *
   * iOS 17 has ProxyConfiguration, but its first releases never send the
   * applied credential (r. 113346270): the 407 went to the system, which
   * asked the user for the password of "HTTP proxy 127.0.0.1" (#46), and
   * every source request failed. The session delegate is not asked on that
   * path, so iOS 17 keeps the proxy dictionary, whose challenge it answers. */
  func harden(_ configuration: URLSessionConfiguration, scope: String? = nil) {
    let configuredPort = port ?? 1
    if #available(iOS 18.0, tvOS 18.0, macOS 15.0, *) {
      guard let endpointPort = NWEndpoint.Port(rawValue: configuredPort) else {
        return
      }
      var proxy = ProxyConfiguration(
        httpCONNECTProxy: .hostPort(
          host: .ipv4(.loopback),
          port: endpointPort
        )
      )
      proxy.allowFailover = false
      proxy.excludedDomains = []
      let credential = credentials(forScope: scope)
      proxy.applyCredential(
        username: credential.username,
        password: credential.password
      )
      configuration.proxyConfigurations = [proxy]
      configuration.connectionProxyDictionary = nil
      return
    }

    hardenLegacy(configuration, configuredPort: configuredPort)
  }

  func hardenLegacy(
    _ configuration: URLSessionConfiguration,
    configuredPort: UInt16? = nil
  ) {
    let configuredPort = configuredPort ?? port ?? 1
    configuration.connectionProxyDictionary = [
      "HTTPEnable": true,
      "HTTPProxy": "127.0.0.1",
      "HTTPPort": Int(configuredPort),
      "HTTPSEnable": true,
      "HTTPSProxy": "127.0.0.1",
      "HTTPSPort": Int(configuredPort),
      "ExceptionsList": [],
      "ExcludeSimpleHostnames": false,
      "SOCKSEnable": false,
      "ProxyAutoConfigEnable": false,
      "ProxyAutoDiscoveryEnable": false,
    ]
  }

  /// The proxy dictionary surfaces HTTPS authentication challenges but returns a 407
  /// as an ordinary response for absolute-form HTTP. Authenticate that one
  /// legacy form preemptively; the loopback proxy strips the hop-by-hop field
  /// before forwarding it. iOS 18+ applies credentials to its CONNECT proxy.
  func authorizeLegacyPlainHttp(_ request: inout URLRequest, scope: String? = nil) {
    guard request.url?.scheme?.lowercased() == "http" else { return }
    if #available(iOS 18.0, tvOS 18.0, macOS 15.0, *) { return }
    request.setValue(
      "Basic \(basicToken(forScope: scope))",
      forHTTPHeaderField: "Proxy-Authorization"
    )
  }

  func proxyCredential(
    for challenge: URLAuthenticationChallenge,
    scope: String? = nil
  ) -> URLCredential? {
    let protectionSpace = challenge.protectionSpace
    guard
      challenge.previousFailureCount == 0,
      protectionSpace.isProxy(),
      protectionSpace.host == "127.0.0.1",
      protectionSpace.port == Int(port ?? 1),
      protectionSpace.authenticationMethod == NSURLAuthenticationMethodHTTPBasic
    else {
      return nil
    }
    let credential = credentials(forScope: scope)
    return URLCredential(
      user: credential.username,
      password: credential.password,
      persistence: .forSession
    )
  }

  private func accept(_ connection: NWConnection) {
    dispatchPrecondition(condition: .onQueue(queue))
    let id = UUID()
    let handler = NemuNativeHttpProxyConnection(
      client: connection,
      queue: queue,
      resolverQueue: resolverQueue,
      expectedBasicToken: basicToken,
      scopeForToken: { [weak self] token in self?.scope(forToken: token) }
    ) { [weak self] in
      // Every connection callback (state, receive, send, timeout, and the
      // resolver hop) runs on `queue`, the same queue `accept` requires.
      guard let self else { return }
      self.connections.removeValue(forKey: id)
      self.refreshConnectionLimit()
    }
    connections[id] = handler
    refreshConnectionLimit()
    handler.start()
  }

  /// Restores the listener's delivery budget, which the Network framework
  /// spends on every accepted connection and never refunds on close.
  private func refreshConnectionLimit() {
    listener?.newConnectionLimit = NemuNativeHttpProxyConnectionBudget
      .newConnectionLimit(liveConnections: connections.count)
  }
}

private final class NemuNativeHttpProxyConnection: @unchecked Sendable {
  private let client: NWConnection
  private let queue: DispatchQueue
  private let resolverQueue: DispatchQueue
  private let expectedBasicToken: String
  private let scopeForToken: (String) -> String?
  private let didFinish: () -> Void
  private var upstream: NWConnection?
  private var headerBuffer = Data()
  private var request: NemuNativeHttpProxyRequest?
  private var endpoints: [NWEndpoint] = []
  private var endpointIndex = 0
  private var endedDirections: Set<Int> = []
  private var timeout: DispatchWorkItem?
  private var finished = false

  init(
    client: NWConnection,
    queue: DispatchQueue,
    resolverQueue: DispatchQueue,
    expectedBasicToken: String,
    scopeForToken: @escaping (String) -> String?,
    didFinish: @escaping () -> Void
  ) {
    self.client = client
    self.queue = queue
    self.resolverQueue = resolverQueue
    self.expectedBasicToken = expectedBasicToken
    self.scopeForToken = scopeForToken
    self.didFinish = didFinish
  }

  func start() {
    scheduleTimeout()
    client.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        self.client.stateUpdateHandler = nil
        self.receiveHeader()
      case .failed, .cancelled:
        self.close()
      default:
        break
      }
    }
    client.start(queue: queue)
  }

  private func scheduleTimeout() {
    let item = DispatchWorkItem { [weak self] in self?.close() }
    timeout = item
    queue.asyncAfter(
      deadline: .now() + nemuNativeProxySetupTimeoutSeconds,
      execute: item
    )
  }

  private func receiveHeader() {
    client.receive(minimumIncompleteLength: 1, maximumLength: 16 * 1024) {
      [weak self] data, _, complete, error in
      guard let self, !self.finished else { return }
      if let data, !data.isEmpty { self.headerBuffer.append(data) }
      do {
        self.request = try NemuNativeHttpProxyRequest.parse(
          self.headerBuffer,
          expectedBasicToken: self.expectedBasicToken,
          scopeForToken: self.scopeForToken
        )
        self.resolveDestination()
      } catch NemuNativeHttpProxyRequestError.incomplete {
        if complete || error != nil || self.headerBuffer.count > nemuNativeProxyHeaderLimit {
          self.sendError(status: 400, reason: "Bad Request")
        } else {
          self.receiveHeader()
        }
      } catch NemuNativeHttpProxyRequestError.unauthorized {
        self.sendAuthenticationRequired()
      } catch NemuNativeHttpProxyRequestError.unsupported {
        self.sendError(status: 501, reason: "Not Implemented")
      } catch {
        self.sendError(status: 400, reason: "Bad Request")
      }
    }
  }

  private func resolveDestination() {
    guard let request else {
      close()
      return
    }
    let host = request.host
    let port = request.port
    // The grant is read when the connection is resolved, so a setting the user
    // just changed (or cleared) applies to the very next request.
    let grant = NemuNativeLocalNetworkAllowance.grant(forScope: request.scope)
    resolverQueue.async { [weak self] in
      let addresses = try? NemuNativeHttpAddressPolicy.validatedAddresses(
        hostname: host,
        port: Int(port),
        grant: grant
      )
      self?.queue.async { [weak self] in
        guard let self, !self.finished else { return }
        if let addresses {
          self.endpoints = Self.makeEndpoints(addresses: addresses, port: port)
          self.endpointIndex = 0
          guard !self.endpoints.isEmpty else {
            self.sendError(status: 502, reason: "Bad Gateway")
            return
          }
          self.connectNextEndpoint()
        } else {
          self.sendError(status: 403, reason: "Forbidden")
        }
      }
    }
  }

  private static func makeEndpoints(addresses: [[UInt8]], port: UInt16) -> [NWEndpoint] {
    guard let endpointPort = NWEndpoint.Port(rawValue: port) else { return [] }
    var seen: Set<Data> = []
    return addresses.compactMap { bytes in
      let data = Data(bytes)
      guard seen.insert(data).inserted else { return nil }
      if bytes.count == 4, let address = IPv4Address(data) {
        return .hostPort(host: .ipv4(address), port: endpointPort)
      }
      if bytes.count == 16, let address = IPv6Address(data) {
        return .hostPort(host: .ipv6(address), port: endpointPort)
      }
      return nil
    }
  }

  private func connectNextEndpoint() {
    guard endpointIndex < endpoints.count else {
      sendError(status: 502, reason: "Bad Gateway")
      return
    }
    let endpoint = endpoints[endpointIndex]
    endpointIndex += 1
    let tcp = NWProtocolTCP.Options()
    tcp.connectionTimeout = Int(nemuNativeProxySetupTimeoutSeconds)
    tcp.noDelay = true
    let candidate = NWConnection(
      to: endpoint,
      using: NWParameters(tls: nil, tcp: tcp)
    )
    upstream = candidate
    candidate.stateUpdateHandler = { [weak self, weak candidate] state in
      guard let self, let candidate, !self.finished else { return }
      switch state {
      case .ready:
        candidate.stateUpdateHandler = nil
        self.activateTunnel(candidate)
      case .failed, .cancelled:
        candidate.stateUpdateHandler = nil
        candidate.cancel()
        if self.upstream === candidate { self.upstream = nil }
        self.connectNextEndpoint()
      default:
        break
      }
    }
    candidate.start(queue: queue)
  }

  private func activateTunnel(_ upstream: NWConnection) {
    timeout?.cancel()
    timeout = nil
    guard let request else {
      close()
      return
    }
    if request.isTunnel {
      let established = Data(
        "HTTP/1.1 200 Connection Established\r\n\r\n".utf8
      )
      client.send(content: established, completion: .contentProcessed {
        [weak self, weak upstream] error in
        guard let self, let upstream, error == nil else {
          self?.close()
          return
        }
        self.sendInitialUpstreamData(
          request.trailingData,
          upstream: upstream
        )
      })
      return
    }
    var preamble = request.upstreamPreamble
    preamble.append(request.trailingData)
    sendInitialUpstreamData(preamble, upstream: upstream)
  }

  private func sendInitialUpstreamData(_ data: Data, upstream: NWConnection) {
    let startRelay = { [weak self, weak upstream] in
      guard let self, let upstream, !self.finished else { return }
      self.relay(from: self.client, to: upstream, direction: 0)
      self.relay(from: upstream, to: self.client, direction: 1)
    }
    guard !data.isEmpty else {
      startRelay()
      return
    }
    upstream.send(content: data, completion: .contentProcessed { [weak self] error in
      guard error == nil else {
        self?.close()
        return
      }
      startRelay()
    })
  }

  private func relay(from source: NWConnection, to destination: NWConnection, direction: Int) {
    source.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) {
      [weak self, weak source, weak destination] data, _, complete, error in
      guard
        let self,
        let source,
        let destination,
        !self.finished
      else { return }
      if error != nil {
        self.close()
        return
      }
      if let data, !data.isEmpty {
        destination.send(content: data, completion: .contentProcessed {
          [weak self, weak source, weak destination] sendError in
          guard
            let self,
            let source,
            let destination,
            !self.finished
          else { return }
          if sendError != nil {
            self.close()
          } else if complete {
            self.endDirection(destination: destination, direction: direction)
          } else {
            self.relay(from: source, to: destination, direction: direction)
          }
        })
      } else if complete {
        self.endDirection(destination: destination, direction: direction)
      } else {
        self.relay(from: source, to: destination, direction: direction)
      }
    }
  }

  private func endDirection(destination: NWConnection, direction: Int) {
    guard endedDirections.insert(direction).inserted else { return }
    destination.send(
      content: nil,
      contentContext: .finalMessage,
      isComplete: true,
      completion: .contentProcessed { [weak self] error in
        guard let self else { return }
        if error != nil || self.endedDirections.count == 2 { self.close() }
      }
    )
  }

  private func sendAuthenticationRequired() {
    let response =
      "HTTP/1.1 407 Proxy Authentication Required\r\n" +
      "Proxy-Authenticate: Basic realm=\"Nemu Native HTTP\"\r\n" +
      "Proxy-Connection: close\r\n" +
      "Connection: close\r\nContent-Length: 0\r\n\r\n"
    sendAndClose(Data(response.utf8))
  }

  private func sendError(status: Int, reason: String) {
    let response =
      "HTTP/1.1 \(status) \(reason)\r\n" +
      "Connection: close\r\nContent-Length: 0\r\n\r\n"
    sendAndClose(Data(response.utf8))
  }

  private func sendAndClose(_ response: Data) {
    timeout?.cancel()
    timeout = nil
    client.send(content: response, completion: .contentProcessed {
      [weak self] _ in self?.close()
    })
  }

  private func close() {
    guard !finished else { return }
    finished = true
    timeout?.cancel()
    timeout = nil
    client.stateUpdateHandler = nil
    upstream?.stateUpdateHandler = nil
    client.cancel()
    upstream?.cancel()
    upstream = nil
    didFinish()
  }
}
