import Foundation
import Security
import CryptoKit
import SwiftUI

/// 登录 token 存在钥匙串里，卸载重装前一直有效，不进 iCloud 备份
enum TokenStore {
    #if DEBUG
    private static let service = "com.lifecopilot.session.debug"
    #else
    private static let service = "com.lifecopilot.session"
    #endif
    private static let deviceKey = "com.lifecopilot.device"

    // 历史版本没有为会话指定账户键。Keychain 将其存为一个空字符串。
    static func read() -> String? { read("") }

    /// 设备标识：保存在钥匙串里，卸载重装也还在，用来认领这台设备之前的匿名数据
    static func deviceId() -> String {
        if let v = read(deviceKey) { return v }
        let v = UUID().uuidString
        write(v, key: deviceKey)
        return v
    }

    private static func read(_ key: String) -> String? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    private static func write(_ v: String, key: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = Data(v.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func write(_ token: String?) {
        if let token { write(token, key: "") }
        else {
            let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: ""]
            SecItemDelete(q as CFDictionary)
        }
    }
}

/// 访问 Node 后端（与 web 端共用同一套 /api）
struct APIClient {
    var baseURL: String
    var token: String? = nil

    struct ServerError: LocalizedError {
        var message: String
        var status: Int = 0
        var errorDescription: String? { message }
    }

    func request<T: Decodable>(_ path: String, method: String = "GET", body: Encodable? = nil, as type: T.Type = T.self, progress: (@MainActor (String) -> Void)? = nil) async throws -> T {
        var rawBase = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        if !rawBase.isEmpty && !rawBase.lowercased().hasPrefix("http://") && !rawBase.lowercased().hasPrefix("https://") {
            rawBase = "http://" + rawBase
        }
        guard let url = URL(string: rawBase + "/api" + path) else {
            throw ServerError(message: L("服务器地址无效，请在“我的”里检查", "Invalid server URL. Please check Settings."))
        }
        var req = URLRequest(url: url, timeoutInterval: 90)
        req.httpMethod = body == nil ? method : (method == "GET" ? "POST" : method)
        req.setValue(AppLanguage.currentAcceptLanguage, forHTTPHeaderField: "Accept-Language")
        req.setValue(TimeZone.current.identifier, forHTTPHeaderField: "X-Timezone")
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(AnyEncodable(body))
        }
        if let progress {
            req.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
            let (bytes, response) = try await URLSession.shared.bytes(for: req)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            var partial = ""
            for try await line in bytes.lines {
                let data = Data(line.utf8)
                let event = try JSONDecoder().decode([String:String].self, from: data)
                if status >= 400 || event["type"] == "error" {
                    throw ServerError(message: event["error"] ?? L("对话中断", "Conversation interrupted"), status: status)
                }
                switch event["type"] {
                case "status":
                    partial = ""
                    await progress(event["text"] ?? "")
                case "delta":
                    partial += event["text"] ?? ""
                    await progress(partial)
                default:
                    if let raw = data as? T { return raw }
        return try JSONDecoder().decode(T.self, from: data)
                }
            }
            throw ServerError(message: L("对话中断，请刷新核对执行结果", "Conversation interrupted. Please refresh to check the result."))
        }
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await URLSession.shared.data(for: req)
        } catch {
            throw ServerError(message: L("连不上服务器（\(rawBase)）：\(error.localizedDescription)", "Cannot reach server (\(rawBase)): \(error.localizedDescription)"))
        }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status >= 400 {
            let msg = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw ServerError(message: msg ?? L("请求失败（\(status)）", "Request failed (\(status))"), status: status)
        }
        if let raw = data as? T { return raw }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

private struct AnyEncodable: Encodable {
    let value: Encodable
    init(_ value: Encodable) { self.value = value }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
}

/// 任意返回值都接受，用于只关心成败的接口
struct Ignored: Decodable {
    init(from decoder: Decoder) throws {}
}

@MainActor
final class Store: ObservableObject {
    /// 模拟器默认连本机 8787；真机（含 Debug）默认连已备案 HTTPS 网关，可在“我的”里改
    #if DEBUG
    @AppStorage("debugServerURL") var serverURL = Store.defaultServer
    #else
    let serverURL = Store.defaultServer
    #endif

    static var defaultServer: String {
        #if targetEnvironment(simulator)
        return "http://localhost:8787"
        #else
        return "https://api.lushu.space"
        #endif
    }

    init() {
        #if DEBUG && !targetEnvironment(simulator)
        if serverURL == "http://localhost:8787"
            || serverURL == "http://127.0.0.1:8787"
            || serverURL == "https://hanxusong.asia/wayfinder" {
            serverURL = Store.defaultServer
        }
        #endif
    }
    @Published var state: AppState?
    @Published var llm = LLMInfo(enabled: false, model: nil)
    @Published var today = DateUtil.today()
    @Published var demo = false
    @Published var error: String?
    @Published var language: AppLanguage = AppLanguage.saved {
        didSet {
            AppLanguage.saved = language
        }
    }
    /// 访客和注册用户都有会话，只有后者可跨设备登录。
    @Published private(set) var token: String?
    @Published var account: AccountInfo?

    var api: APIClient { APIClient(baseURL: serverURL, token: token) }
    var loggedIn: Bool { token != nil && account?.loggedIn == true && account?.anonymous == false }

    // Cache only task titles and dates, never chat, journal text or credentials.
    private var snapshotURL: URL? {
        guard let token else { return nil }
        let digest = SHA256.hash(data: Data((serverURL + "|" + token).utf8))
        let name = digest.map { String(format: "%02x", $0) }.joined()
        return URL.cachesDirectory.appendingPathComponent("actions-" + name)
    }

    var lastActions: [String] {
        guard let url = snapshotURL, let data = try? Data(contentsOf: url) else { return [] }
        return (try? JSONDecoder().decode([String].self, from: data)) ?? []
    }

    private func cacheActions(_ response: StateResponse) {
        guard let url = snapshotURL else { return }
        if response.demo == true { return }
        var pending: [GoalTask] = []
        for goal in response.state.goals where goal.status == "active" {
            pending.append(contentsOf: goal.activeTasks.filter { $0.status == .todo })
        }
        pending.sort { $0.due < $1.due }
        let rows: [String] = pending.prefix(10).map { "\($0.due) · \($0.title)" }
        try? JSONEncoder().encode(rows).write(to: url, options: [.atomic, .completeFileProtection])
    }

    func setToken(_ t: String?) {
        if let url = snapshotURL { try? FileManager.default.removeItem(at: url) }
        LocalReminders.cancel()
        state = nil
        account = nil
        error = nil
        TokenStore.write(t)
        token = t
    }

    /// 登录成功后：保存 token，重新加载这个账户的数据
    func signIn(token t: String) async {
        setToken(t)
        state = nil
        await boot()
    }

    func signOut() async {
        _ = try? await api.request("/auth/logout", method: "POST", body: [String: String](), as: Ignored.self)
        setToken(nil)
        state = nil
        await boot()
    }

    /// 同意隐私政策与用户协议
    func acceptPrivacy() async {
        guard let version = account?.privacyVersion else { return }
        do {
            _ = try await api.request("/account/privacy", method: "POST", body: ["version": version], as: Ignored.self)
            await refresh()
        } catch { self.error = error.localizedDescription }
    }

    func deleteAccount() async throws {
        _ = try await api.request("/account", method: "DELETE", as: Ignored.self)
        setToken(nil)
        state = nil
        await boot()
    }

    func refresh(recover: Bool = true) async {
        guard let session = token else { return }
        let client = api
        do {
            let current: AccountInfo = try await client.request("/account")
            guard token == session else { return }
            account = current
            guard current.privacyAccepted == true else {
                if let url = snapshotURL { try? FileManager.default.removeItem(at: url) }
                LocalReminders.cancel()
                state = nil; error = nil; return
            }
            let r: StateResponse = try await client.request("/state")
            guard token == session else { return }
            state = r.state
            llm = r.llm
            today = r.today
            demo = r.demo ?? false
            error = nil
            cacheActions(r)
            if !demo { LocalReminders.refresh(r.state, user: current.userId) }
        } catch {
            // token 失效（在别处退出、账户已注销）：回到未登录状态再试一次
            guard token == session else { return }
            if let e = error as? APIClient.ServerError, e.status == 401 {
                setToken(nil)
                if recover { await boot(recover: false) }
                else { self.error = e.localizedDescription }
                return
            }
            self.error = error.localizedDescription
        }
    }

    /// 仅在冷启动时恢复会话，避免阻塞首帧或在退出时重新读取旧令牌。
    func start() async {
        if token == nil {
            let stored = await Task.detached(priority: .userInitiated) { TokenStore.read() }.value
            if token == nil { token = stored }
        }
        await boot()
    }

    /// 没有登录 token 时先拿一个设备匿名账户，保证每台设备的数据互不可见
    private func ensureToken() async throws {
        guard token == nil else { return }
        let deviceID = await Task.detached(priority: .userInitiated) { TokenStore.deviceId() }.value
        struct R: Decodable { var token: String }
        let r: R = try await api.request("/auth/anonymous", method: "POST", body: ["deviceId": deviceID])
        if token == nil { setToken(r.token) }
    }

    func boot(recover: Bool = true) async {
        do { try await ensureToken() }
        catch { self.error = error.localizedDescription; return }
        await refresh(recover: recover)
    }

    func setCloudAI(_ enabled: Bool) async throws {
        guard let info = account, let version = info.privacyVersion, let provider = info.aiProvider else { return }
        struct Consent: Encodable { var enabled: Bool; var provider: String; var version: String }
        try await act("/account/ai", body: Consent(enabled: enabled, provider: provider, version: version), as: Ignored.self)
    }

    /// 调用接口后刷新全局状态
    @discardableResult
    func act<T: Decodable>(_ path: String, method: String = "POST", body: Encodable? = nil, as type: T.Type = Ignored.self) async throws -> T {
        let r: T = try await api.request(path, method: method, body: body ?? [String: String](), as: T.self)
        if path == "/reset", let url = snapshotURL { try? FileManager.default.removeItem(at: url) }
        await refresh()
        if error != nil { error = "操作已保存，刷新未完成，请重新连接后核对。" }
        return r
    }

    /// 只调用、不刷新（对话类接口）
    func call<T: Decodable>(_ path: String, body: Encodable, as type: T.Type) async throws -> T {
        try await api.request(path, method: "POST", body: body, as: T.self)
    }
}
