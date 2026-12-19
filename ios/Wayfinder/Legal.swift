import SwiftUI
import WebKit

/// 打开隐私政策、用户协议（服务器上的 /legal/ 页面）
struct LegalView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var page: Page

    enum Page: String, Identifiable {
        case privacy, terms
        var id: String { rawValue }
        var title: String { self == .privacy ? "隐私政策" : "用户协议" }
        var path: String { "/legal/\(rawValue).html" }
    }

    var body: some View {
        NavigationStack {
            WebDoc(url: store.api.documentURL(page.path))
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(page.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
    }
}

/// 轻量网页容器
struct WebDoc: UIViewRepresentable {
    var url: URL?
    func makeUIView(context: Context) -> WKWebView {
        let w = WKWebView()
        w.isOpaque = false
        w.backgroundColor = .clear
        if let url { w.load(URLRequest(url: url)) }
        return w
    }
    func updateUIView(_ w: WKWebView, context: Context) {
        guard let url, w.url != url else { return }
        w.load(URLRequest(url: url))
    }
}

extension APIClient {
    /// 服务器上的文档地址（和 API 同一个域名）
    func documentURL(_ path: String) -> URL? {
        var base = baseURL.trimmingCharacters(in: .whitespaces)
        if !base.lowercased().hasPrefix("http") { base = "http://" + base }
        return URL(string: base.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path)
    }
}

/// 首次使用：先同意隐私政策与用户协议，才能开始
struct PrivacyGateView: View {
    @EnvironmentObject var store: Store
    @State private var doc: LegalView.Page?
    @State private var busy = false
    @State private var agreed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Spacer(minLength: 40)
            Image(systemName: "location.north.circle.fill")
                .font(.system(size: 52))
                .foregroundStyle(Color.wechat)
            Text("欢迎使用路书").font(.largeTitle.bold())
            Text("在开始之前，请阅读并同意下面的内容。我们只收集让你用起来需要的信息，可以随时在“我的”里查看、修改或删除。")
                .font(.subheadline).foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 14) {
                ForEach([LegalView.Page.privacy, .terms], id: \.self) { p in
                    Button { doc = p } label: {
                        HStack {
                            Text(p.title).foregroundStyle(.primary)
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                    }
                }
            }
            .padding(16)
            .background(Color.chatCard, in: RoundedRectangle(cornerRadius: 14))

            Toggle(isOn: $agreed) {
                Text("我已阅读并同意《隐私政策》和《用户协议》").font(.subheadline)
            }
            .tint(Color.wechat)

            Spacer()

            if let error = store.error { Text(error).font(.footnote).foregroundStyle(.red) }
            Button {
                busy = true
                Task {
                    await store.acceptPrivacy()
                    busy = false
                }
            } label: {
                HStack {
                    Spacer()
                    if busy { ProgressView().tint(.white) } else { Text("同意并继续").font(.headline) }
                    Spacer()
                }
                .frame(height: 50)
                .background(agreed ? Color.wechat : Color.wechat.opacity(0.35), in: RoundedRectangle(cornerRadius: 14))
                .foregroundStyle(.white)
            }
            .disabled(!agreed || busy)
        }
        .padding(24)
        .background(Color(.systemGroupedBackground))
        .sheet(item: $doc) { LegalView(page: $0) }
    }
}

/// 网页版“我的记录”：在 App 内打开，token 放在地址的 # 后面，不经过 Safari、不进浏览历史
struct RecordsWebView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            WebDoc(url: store.api.documentURL("/records.html" + (store.token.map { "#t=" + ($0.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "") } ?? "")))
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle("我的记录")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
    }
}
