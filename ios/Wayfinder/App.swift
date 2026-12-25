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
    @Published var planAdjustRequest: PlanAdjustRequest?

    struct PlanAdjustRequest: Equatable {
        let id = UUID()
        let goalId: String
        let goalTitle: String
    }

    func openPlanAdjust(goalId: String, goalTitle: String) {
        planAdjustRequest = PlanAdjustRequest(goalId: goalId, goalTitle: goalTitle)
        tab = .review
    }
}

struct RootView: View {
    @EnvironmentObject var store: Store
    @StateObject private var router = Router()
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// 开屏动画至少播完一遍，避免网络快时一闪而过
    @State private var splashPlayed = false
    @State private var splashGone = false

    @AppStorage("trialUserID") private var trialUserID = ""
    @State private var legacyChoice: String?

    private var loaded: Bool { store.account?.anonymous == true || store.state != nil || store.account?.privacyAccepted == false || store.error != nil }
    private var readyToDismissSplash: Bool { splashPlayed && loaded }

    var body: some View {
        ZStack {
            Group {
                if let info = store.account, info.anonymous == true, trialUserID != info.userId {
                    PhoneLoginView(onTrial: { trialUserID = info.userId })
                } else if store.account?.privacyAccepted == false {
                    PrivacyGateView()
                } else if let s = store.state {
                    if let info = store.account, info.aiAvailable == true, info.aiConsent != true,
                       info.aiDecided != true, info.aiDecided != nil || legacyChoice != info.userId {
                        AIChoiceView(info: info) { legacyChoice = info.userId }
                    } else if s.profile.name.isEmpty && s.goals.isEmpty && s.journals.isEmpty {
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
                SplashView { splashPlayed = true }
                    .transition(.opacity)
                    .zIndex(1)
            }
        }
        .environmentObject(router)
        .task { await store.start() }
        .onChange(of: store.loggedIn) { _, loggedIn in
            if loggedIn { trialUserID = "" }
        }
        .task(id: readyToDismissSplash) {
            guard readyToDismissSplash, !splashGone else { return }
            if !reduceMotion {
                do { try await Task.sleep(for: .milliseconds(450)) }
                catch { return }
            }
            withAnimation(.easeOut(duration: reduceMotion ? 0.15 : 0.35)) { splashGone = true }
        }
        .onChange(of: phase) { _, p in
            if p == .active { Task { await store.refresh() } }
        }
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
    @State private var step = 0
    @State private var name = ""
    @State private var occupation = ""
    @State private var weeklyHours = 6.0
    @FocusState private var focusedField: Field?

    private enum Field { case name, occupation }

    private var canStart: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        NavigationStack {
            Group {
                if step == 0 {
                    introStep
                } else {
                    profileStep
                }
            }
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
        }
    }

    private var introStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 12) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(Color.wechat.opacity(0.14))
                            .frame(width: 68, height: 68)
                        Image(systemName: "location.north.circle.fill")
                            .font(.system(size: 38))
                            .foregroundStyle(Color.wechat)
                    }
                    Text("路书")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.wechatInk)
                    Text("把目标走到终点")
                        .font(.largeTitle.bold())
                    Text("设定一个有截止日的目标，路书会陪你一步步把它做成。")
                        .font(.body)
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 24)

                VStack(spacing: 14) {
                    featureRow("calendar.badge.clock", .wechat, "拆成每周做得到的计划", "考证、比赛、作品或存钱，按截止日和可用时间倒推")
                    featureRow("bubble.left.and.bubble.right.fill", Color.series[1], "每天陪你说两句、对一次账", "轻复盘记录进展，不用填繁琐的表格")
                    featureRow("arrow.triangle.branch", .amber, "节奏打乱时，帮你重新规划", "找出落后原因，重排一个还能完成的方案")
                }
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 24)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 12) {
                Button {
                    withAnimation(.easeInOut(duration: 0.22)) { step = 1 }
                } label: {
                    Text("开始使用")
                        .font(.headline)
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 15)
                        .background(Color.wechat, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }

                HStack(spacing: 16) {
                    AsyncButton {
                        try await store.act("/demo")
                    } label: {
                        Text("先看看示例")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.top, 2)
            }
            .padding(.horizontal, 24)
            .padding(.top, 12)
            .padding(.bottom, 16)
            .background(.bar)
        }
    }

    private var profileStep: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("先简单认识一下你")
                        .font(.title2.bold())
                    Text("每周投入按工作忙的时候算，不用乐观。示例数据和你自己的数据分开保存。")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .padding(.top, 8)

                VStack(spacing: 0) {
                    HStack {
                        Text("称呼")
                            .frame(width: 56, alignment: .leading)
                        TextField("怎么称呼你", text: $name)
                            .focused($focusedField, equals: .name)
                            .submitLabel(.next)
                            .onSubmit { focusedField = .occupation }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 14)

                    Divider().padding(.leading, 16)

                    HStack {
                        Text("职业")
                            .frame(width: 56, alignment: .leading)
                        TextField("选填，如程序员、产品经理", text: $occupation)
                            .focused($focusedField, equals: .occupation)
                            .submitLabel(.done)
                            .onSubmit { focusedField = nil }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 14)

                    Divider().padding(.leading, 16)

                    Stepper("每周可投入 \(Int(weeklyHours)) 小时", value: $weeklyHours, in: 1 ... 40)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                }
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("创建画像")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("返回") {
                    focusedField = nil
                    withAnimation(.easeInOut(duration: 0.22)) { step = 0 }
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                AsyncButton {
                    focusedField = nil
                    try await store.act("/profile", method: "PUT", body: ["name": .s(name.trimmingCharacters(in: .whitespaces)), "occupation": .s(occupation.trimmingCharacters(in: .whitespaces)), "weeklyHours": .n(weeklyHours)] as [String: JSONValue])
                } label: {
                    Text("开启我的路书")
                        .font(.headline)
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 15)
                        .background(canStart ? Color.wechat : Color.wechat.opacity(0.35), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .disabled(!canStart)
            }
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 14)
            .background(.bar)
        }
    }

    private func featureRow(_ icon: String, _ color: Color, _ title: String, _ desc: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: icon)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(color)
                .frame(width: 38, height: 38)
                .background(color.opacity(0.14), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(desc).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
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

private struct AIChoiceView: View {
    @EnvironmentObject private var store: Store
    let info: AccountInfo
    let completed: () -> Void
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Image(systemName: "sparkles").font(.largeTitle).foregroundStyle(Color.wechat)
                Text("要让 AI 帮你规划吗？").font(.title.bold())
                Text("从第一个目标开始，AI 会结合你的背景、截止日期和每周空闲时间，帮你安排每个阶段的任务。")
                Text("开启后，路书会按需将对话、画像、目标、习惯，以及你授权使用的记忆、复盘和财务信息发送给 \(info.aiProvider ?? "模型服务商")。")
                Text("选择规则模式时，服务器按固定规则生成计划，不向模型服务商发送信息。之后可在“我的”中更改。")
                    .foregroundStyle(.secondary)
                if let error { Text(error).foregroundStyle(Color.alertRed) }
                Button { choose(true) } label: {
                    Text("同意并开启云端 AI").bold().frame(maxWidth: .infinity).padding(.vertical, 14)
                }
                .foregroundStyle(.white).background(Color.wechat, in: RoundedRectangle(cornerRadius: 14))
                Button("先用规则模式") { choose(false) }.frame(maxWidth: .infinity)
                    .foregroundStyle(Color.wechatInk)
                if saving { ProgressView().frame(maxWidth: .infinity) }
            }
            .padding(26).padding(.top, 40)
        }
        .disabled(saving)
    }

    private func choose(_ enabled: Bool) {
        guard !saving else { return }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await store.setCloudAI(enabled)
                if let failure = store.error { error = failure; return }
                completed()
            } catch { self.error = error.localizedDescription }
        }
    }
}
