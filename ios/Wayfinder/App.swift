import SwiftUI
import Charts

@main
struct LifeCopilotApp: App {
    @StateObject private var store = Store()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .tint(.wechat)
        }
    }
}

enum AppTab: Hashable { case today, goals, review, me }

/// 页面间跳转（例如从“主动发现”跳到目标详情）
final class Router: ObservableObject {
    @Published var tab: AppTab = Router.initialTab

    /// 调试用：启动参数 -tab review 直接打开复盘页，方便截图
    private static var initialTab: AppTab {
        #if DEBUG
        switch UserDefaults.standard.string(forKey: "tab") {
        case "goals": return .goals
        case "review": return .review
        case "me": return .me
        default: return .today
        }
        #else
        return .today
        #endif
    }
    @Published var goalPath: [String] = []
    @Published var startChat = false
}

struct RootView: View {
    @EnvironmentObject var store: Store
    @StateObject private var router = Router()
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// 开屏动画至少播完一遍，避免网络快时一闪而过
    @State private var splashPlayed = false
    @State private var splashGone = false

    private var loaded: Bool { store.state != nil || store.account?.privacyAccepted == false || store.error != nil }

    var body: some View {
        ZStack {
            Group {
                if store.account?.privacyAccepted == false {
                    PrivacyGateView()
                } else if let s = store.state {
                    if s.profile.name.isEmpty && s.goals.isEmpty && s.journals.isEmpty {
                        WelcomeView()
                    } else {
                        tabs
                    }
                } else if let err = store.error {
                    ConnectView(error: err)
                } else {
                    Color(.systemGroupedBackground).ignoresSafeArea()
                }
            }
            if !splashGone {
                SplashView(waiting: !loaded)
                    .transition(.opacity)
                    .zIndex(1)
            }
        }
        .environmentObject(router)
        .task { await store.boot() }
        .task {
            try? await Task.sleep(for: .milliseconds(reduceMotion ? 400 : 1150))
            splashPlayed = true
            hideSplashIfReady()
        }
        .onChange(of: loaded) { _, _ in hideSplashIfReady() }
        .onChange(of: phase) { _, p in
            if p == .active { Task { await store.refresh() } }
        }
    }

    private func hideSplashIfReady() {
        guard splashPlayed, loaded, !splashGone else { return }
        withAnimation(.easeOut(duration: 0.35)) { splashGone = true }
    }

    private var tabs: some View {
        TabView(selection: $router.tab) {
            TodayView().tabItem { Label("今日", systemImage: "sun.max") }.tag(AppTab.today)
            GoalsView().tabItem { Label("成长", systemImage: "point.topleft.down.to.point.bottomright.curvepath") }.tag(AppTab.goals)
            ReviewView().tabItem { Label("复盘", systemImage: "mic.circle.fill") }.tag(AppTab.review)
            ProfileView().tabItem { Label("我的", systemImage: "person") }.tag(AppTab.me)
        }
    }
}

/// 连不上后端时的引导页
struct ConnectView: View {
    @EnvironmentObject var store: Store
    var error: String
    @State private var url = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(error).foregroundStyle(.secondary)
                }
                #if DEBUG
                Section {
                    TextField("http://192.168.1.10:8787", text: $url)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                } header: {
                    Text("服务器地址")
                } footer: {
                    Text("在电脑上运行 npm start。模拟器可以用 localhost，真机请填电脑的局域网 IP，并保证手机和电脑在同一个 Wi-Fi。")
                }
                #endif
                Section {
                    AsyncButton {
                        #if DEBUG
                        if store.serverURL != url { store.setToken(nil); store.serverURL = url }
                        #endif
                        await store.boot()
                    } label: { Text("重新连接") }
                }
            }
            .navigationTitle("连接路书")
            .onAppear { url = store.serverURL }
        }
    }
}

struct WelcomeView: View {
    @EnvironmentObject var store: Store
    @State private var name = ""
    @State private var occupation = ""
    @State private var weeklyHours = 6.0
    @State private var loggingIn = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        Image(systemName: "location.north.circle.fill").font(.system(size: 44)).foregroundStyle(Color.wechat)
                        Text("路书").font(.subheadline).foregroundStyle(.secondary)
                        Text("把目标走到终点").font(.title2.bold())
                        Text("设定一个有截止日的目标，比如考一场试、跑一场比赛、完成一个作品、存一笔钱。路书会把它拆成每周做得到的计划，每天陪你说两句、对一次账；工作或生活打乱节奏时，帮你找出原因，重排一个还能完成的计划。")
                            .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 8)
                }
                Section {
                    TextField("怎么称呼你", text: $name)
                    TextField("职业", text: $occupation)
                    Stepper("每周可投入 \(Int(weeklyHours)) 小时", value: $weeklyHours, in: 1 ... 40)
                } header: {
                    Text("先简单认识一下你")
                } footer: {
                    Text("每周投入按工作忙的时候算，不用乐观。示例数据和你自己的数据分开保存。")
                }
                Section {
                    AsyncButton {
                        try await store.act("/profile", method: "PUT", body: ["name": .s(name), "occupation": .s(occupation), "weeklyHours": .n(weeklyHours)] as [String: JSONValue])
                    } label: { Text("开始").frame(maxWidth: .infinity) }
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                    AsyncButton {
                        try await store.act("/demo")
                    } label: { Text("先看看示例（一位边上班边备考雅思的产品经理）").frame(maxWidth: .infinity) }
                }
                Section {
                    Button { loggingIn = true } label: { Text("已有账号？手机号登录").frame(maxWidth: .infinity) }
                }
            }
            .sheet(isPresented: $loggingIn) { PhoneLoginView() }
        }
    }
}

/// 轻量 JSON 值，方便拼请求体
enum JSONValue: Encodable {
    case s(String), n(Double), b(Bool), a([JSONValue]), o([String: JSONValue]), null
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .s(let v): try c.encode(v)
        case .n(let v): try c.encode(v)
        case .b(let v): try c.encode(v)
        case .a(let v): try c.encode(v)
        case .o(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
}

// MARK: - 航线图：计划进度 vs 实际进度

struct RouteChart: View {
    var goal: Goal
    var today: String

    private struct Point: Identifiable { var id: String { "\(series)-\(day)" }; var day: Date; var value: Double; var series: String }

    private var points: [Point] {
        let start = String(goal.createdAt.prefix(10))
        let span = max(1, DateUtil.diff(goal.deadline, start))
        let tasks = goal.activeTasks
        let total = Double(max(1, tasks.count))
        let nowIdx = max(0, min(span, DateUtil.diff(today, start)))
        let step = max(1, span / 40)
        var out: [Point] = []
        for d in stride(from: 0, through: span, by: step) {
            let day = DateUtil.add(start, days: d)
            out.append(Point(day: DateUtil.parse(day), value: Double(tasks.filter { $0.due <= day }.count) / total, series: "计划"))
        }
        for d in Set(Array(stride(from: 0, through: nowIdx, by: step)) + [nowIdx]).sorted() {
            let day = DateUtil.add(start, days: d)
            let done = tasks.filter { $0.status == .done && ($0.doneAt ?? $0.due) <= day }.count
            out.append(Point(day: DateUtil.parse(day), value: Double(done) / total, series: "实际"))
        }
        return out
    }

    var body: some View {
        Chart(points) { p in
            LineMark(x: .value("日期", p.day), y: .value("进度", p.value))
                .foregroundStyle(by: .value("线", p.series))
                .lineStyle(p.series == "计划" ? StrokeStyle(lineWidth: 2, dash: [4, 4]) : StrokeStyle(lineWidth: 2.5))
                .interpolationMethod(.monotone)
        }
        .chartForegroundStyleScale(["计划": Color(.systemGray3), "实际": Color.wechat])
        .chartYScale(domain: 0 ... 1)
        .chartYAxis { AxisMarks(values: [0, 0.5, 1]) { v in AxisGridLine(); AxisValueLabel { Text("\(Int((v.as(Double.self) ?? 0) * 100))%") } } }
        .chartXAxis { AxisMarks(values: .automatic(desiredCount: 3)) { _ in AxisValueLabel(format: .dateTime.month().day()) } }
        .chartLegend(position: .bottom, alignment: .leading)
        .frame(height: 150)
        .accessibilityLabel("计划进度与实际进度对比")
    }
}
