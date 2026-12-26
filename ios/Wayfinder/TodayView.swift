import SwiftUI

struct TodayView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    @State private var showStreakSheet = false
    @State private var recovery: GoalTask?
    @State private var creatingGoal = false
    @State private var presetGoalTitle = ""

    var body: some View {
        NavigationStack {
            if let s = store.state {
                let streak = activeStreakDays(s)
                List {
                    if store.demo { demoBanner }
                    header(s)
                    weekSection(s)
                    if !s.goals.isEmpty && !s.journals.contains(where: { $0.date == store.today }) {
                        Section {
                            Button { router.tab = .review } label: {
                                HStack(spacing: 12) {
                                    Image(systemName: "mic.fill").foregroundStyle(.white).frame(width: 32, height: 32).background(Color.wechat, in: RoundedRectangle(cornerRadius: 8))
                                    VStack(alignment: .leading) {
                                        Text("花两分钟说说今天").foregroundStyle(.primary)
                                        Text("核对清单，记录进展和遇到的困难").font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                                }
                            }
                        }
                    }
                    insightSection(s)
                    habitSection(s)
                }
                .listStyle(.insetGrouped)
                .refreshable { await store.boot() }
                .navigationTitle(L("今日", "Today"))
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            showStreakSheet = true
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "flame.fill")
                                Text("\(streak) 天")
                            }
                            .font(.subheadline.weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(streak > 0 ? Color.wechatInk : .secondary)
                        }
                        .accessibilityLabel("连续坚持 \(streak) 天")
                    }
                }
                .sheet(isPresented: $showStreakSheet) {
                    StreakSummarySheet(
                        state: s,
                        today: store.today,
                        streak: streak,
                        activeDates: activeDateSet(s),
                        onStartReview: {
                            showStreakSheet = false
                            router.tab = .review
                        }
                    )
                }
                .onAppear {
                    if router.startFirstGoal && !store.demo {
                        router.startFirstGoal = false
                        creatingGoal = s.goals.isEmpty
                    }
                }
                .sheet(item: $recovery) { task in
                    if let goal = s.goals.first(where: { $0.id == task.goalId }) {
                        RecoverySheet(goal: goal, task: task)
                    }
                }
                .sheet(isPresented: $creatingGoal) {
                    NewGoalSheet(initialTitle: presetGoalTitle)
                }
            }
        }
    }

    private func header(_ s: AppState) -> some View {
        let active = s.goals.filter { $0.status == "active" }
        let dueToday = active.flatMap { $0.activeTasks.filter { $0.status == .todo && $0.due <= store.today } }
        let estHours = dueToday.reduce(0.0) { $0 + $1.estimateHours }
        return Section {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(DateUtil.label(store.today)) \(DateUtil.weekday(store.today))").font(.subheadline).foregroundStyle(.secondary)
                Text("\(greeting())，\(s.profile.name.isEmpty ? "朋友" : s.profile.name)").font(.title2.bold())
                if !active.isEmpty {
                    if !dueToday.isEmpty {
                        Text("今天还有 \(dueToday.count) 件事 · 预计 \(estHours.formatted()) 小时")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    } else {
                        Text("今天没有到期待办，可以休息或提前开始")
                            .font(.subheadline)
                            .foregroundStyle(Color.wechatInk)
                    }
                }
                if !store.llm.enabled { Tag(text: "规则模式").padding(.top, 2) }
            }
            .padding(.top, 4)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 2, trailing: 12))
        }
    }

    private func activeDateSet(_ s: AppState) -> Set<String> {
        var dates = Set<String>()
        for j in s.journals { dates.insert(j.date) }
        for h in s.habits {
            for log in h.logs where log.done { dates.insert(log.date) }
        }
        // 已完成的计划任务也计入连续坚持天数
        for g in s.goals {
            for t in g.tasks where t.status == .done {
                if let doneAt = t.doneAt, !doneAt.isEmpty {
                    dates.insert(String(doneAt.prefix(10)))
                }
            }
        }
        return dates
    }

    private func activeStreakDays(_ s: AppState) -> Int {
        let dates = activeDateSet(s)
        var cursor = store.today
        if !dates.contains(cursor) {
            cursor = DateUtil.add(cursor, days: -1)
        }
        var count = 0
        while dates.contains(cursor) {
            count += 1
            cursor = DateUtil.add(cursor, days: -1)
        }
        return count
    }

    private func focusGoal(_ s: AppState) -> Goal? {
        let active = s.goals.filter { $0.status == "active" }
        return active.first { $0.horizon != "long" && !$0.tasks.isEmpty } ?? active.first
    }

    @ViewBuilder
    private func insightSection(_ s: AppState) -> some View {
        let items = s.insights.filter { $0.status == "new" }.prefix(5)
        if !items.isEmpty {
            Section {
                ForEach(Array(items)) { i in InsightRow(insight: i) }
            } header: {
                HStack { Text("路书发现"); Spacer(); Text("\(items.count) 条待处理") }
            }
        }
    }

    private var demoBanner: some View {
        Section {
            HStack(spacing: 10) {
                Text("正在查看示例：小周，边上班边备考雅思。你自己的数据不受影响。").font(.footnote)
                Spacer()
                AsyncButton { try await store.act("/demo/exit") } label: { Text("退出示例") }
                    .buttonStyle(.borderedProminent).controlSize(.small)
            }
        }
        .listRowBackground(Color.amber.opacity(0.12))
    }

    /// 首页只看这一周：做得到什么、下一件做什么。整体进度和偏差放在目标详情里
    @ViewBuilder
    private func weekSection(_ s: AppState) -> some View {
        let active = s.goals.filter { $0.status == "active" }
        if active.isEmpty && !s.goals.isEmpty {
            Section {
                Text(s.goals.contains(where: { $0.status == "paused" }) ? "暂无进行中的目标，可在计划中恢复。" : "目标都已结束，回顾一下成果吧。")
                Button("查看计划") { router.goalPath = []; router.tab = .goals }
                Button("新建目标") { creatingGoal = true }
            }
        } else if active.isEmpty {
            Section {
                VStack(spacing: 12) {
                    Text("你最近最想完成什么？").font(.headline)
                    Text("选一个方向或自定义目标，路书会按你的每周可用时间拆成每天做得到的行动。")
                        .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button {
                        presetGoalTitle = ""
                        creatingGoal = true
                    } label: {
                        Text("设定第一个目标").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        ForEach(["雅思考到 7 分", "准备跳槽", "改善身体状态", "完成储蓄计划"], id: \.self) { preset in
                            Button {
                                presetGoalTitle = preset
                                creatingGoal = true
                            } label: {
                                Text(preset)
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(.primary)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 8)
                                    .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .frame(maxWidth: .infinity).padding(.vertical, 10)
            }
        } else {
            let ws = DateUtil.weekStart(store.today)
            let we = DateUtil.add(ws, days: 6)
            let tasks = weekTasks(active, from: ws, to: we)
            let done = tasks.filter { $0.1.status == .done }.count
            let open = weekTasks(active, from: "", to: "9999-12-31").filter { $0.1.status == .todo }
            let next = open.first { $0.1.due <= store.today } ?? open.first
            let multi = active.count > 1
            let todayOthers = tasks.filter { $0.1.id != next?.1.id && $0.1.due <= store.today }
            let laterWeek = tasks.filter { $0.1.id != next?.1.id && $0.1.due > store.today && $0.1.due <= we }

            Section {
                if let g = next?.0 ?? focusGoal(s) {
                    Button {
                        router.goalPath = [g.id]
                        router.tab = .goals
                    } label: {
                        let left = DateUtil.diff(g.deadline, store.today)
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(g.title).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                                Text(left > 0 ? "距离截止还有 \(left) 天" : left == 0 ? "就是今天" : "已经过了截止日")
                                    .font(.title3.bold()).foregroundStyle(.primary)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                    }
                }
                if let (g, t) = next {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(alignment: .top, spacing: 12) {
                            AsyncButton {
                                try await store.act("/goals/\(t.goalId)/tasks/\(t.id)", method: "PATCH", body: ["status": "done"])
                            } label: { CheckCircle(status: .todo) }
                                .buttonStyle(.plain)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(t.due < store.today ? "逾期 · \(DateUtil.label(t.due))" : t.due == store.today ? "今天最重要的事" : "下一件 · \(DateUtil.label(t.due))")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(Color.wechatInk)
                                Text(t.title).font(.headline)
                                Text("预计 \(t.estimateHours.formatted()) 小时" + (multi ? " · \(g.title)" : ""))
                                    .font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                        HStack(spacing: 8) {
                            AsyncButton {
                                try await store.act("/goals/\(t.goalId)/tasks/\(t.id)", method: "PATCH", body: ["status": "done"])
                            } label: {
                                Label("完成", systemImage: "checkmark").font(.caption.weight(.semibold))
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)

                            if t.estimateHours >= 0.5 && (!g.isFixed || g.deadline >= store.today) {
                                AsyncButton {
                                    try await store.act("/goals/\(g.id)/tasks/\(t.id)/split", body: ["hours": t.estimateHours])
                                } label: { Text("先做 15 分钟") }
                                    .buttonStyle(.bordered).controlSize(.small)
                            }
                            Button(t.due > store.today ? "改期" : "今天没时间") { recovery = t }
                                .buttonStyle(.bordered).controlSize(.small)
                        }
                    }
                    .padding(.vertical, 4)
                } else {
                    Text(tasks.contains { $0.1.status == .skipped } ? "本周有跳过的任务，请检查是否需要重排。" : "暂无待办，可补充行动或确认目标成果。").foregroundStyle(.secondary)
                }
                ForEach(todayOthers, id: \.1.id) { g, t in
                    TaskRow(task: t, goalTitle: multi ? g.title : nil)
                }
            } header: {
                HStack { Text("今日行动"); Spacer(); Text(tasks.isEmpty ? "本周没有安排" : "本周 \(done)/\(tasks.count) 项") }
            } footer: {
                Text("提前开始会从原任务拆出 15 分钟，剩余时间保留在原任务中。")
            }

            if !laterWeek.isEmpty {
                Section("本周后续安排") {
                    ForEach(laterWeek, id: \.1.id) { g, t in
                        TaskRow(task: t, goalTitle: multi ? g.title : nil)
                    }
                }
            }
        }
    }

    private func weekTasks(_ goals: [Goal], from: String, to: String) -> [(Goal, GoalTask)] {
        var out: [(Goal, GoalTask)] = []
        for g in goals {
            for t in g.activeTasks where t.due >= from && t.due <= to { out.append((g, t)) }
        }
        out.sort { ($0.1.due, $0.0.deadline, $0.1.id) < ($1.1.due, $1.0.deadline, $1.1.id) }
        return out
    }

    @ViewBuilder
    private func habitSection(_ s: AppState) -> some View {
        let weekday = DateUtil.diff(store.today, DateUtil.weekStart(store.today)) + 1
        let habits = s.habits.filter { $0.weekdays?.contains(weekday) ?? true }
        if !habits.isEmpty {
            Section {
                ForEach(habits) { h in
                    let log = h.logs.first { $0.date == store.today }
                    // 三态：未记录 → 做到了 → 没做到 → 未记录
                    let nextDone: JSONValue = log == nil ? .b(true) : log!.done ? .b(false) : .null
                    HStack(spacing: 12) {
                        AsyncButton {
                            try await store.act("/habits/\(h.id)/log", body: ["date": .s(store.today), "done": nextDone] as [String: JSONValue])
                        } label: {
                            Image(systemName: log == nil ? "circle" : log!.done ? "checkmark.circle.fill" : "xmark.circle.fill")
                                .font(.title2)
                                .foregroundStyle(log == nil ? Color(.systemGray3) : log!.done ? Color.wechat : Color.alertRed)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(h.title)：\(log == nil ? "未记录" : log!.done ? "做到了" : "没做到")，点击切换")
                        VStack(alignment: .leading) {
                            Text(h.title)
                            if !h.cue.isEmpty { Text(h.cue).font(.footnote).foregroundStyle(.secondary) }
                        }
                        Spacer()
                        HStack(spacing: 3) {
                            ForEach(-6 ... 0, id: \.self) { off in
                                let l = h.logs.first { $0.date == DateUtil.add(store.today, days: off) }
                                Circle().fill(l == nil ? Color(.systemGray5) : l!.done ? Color.wechat : Color.alertRed.opacity(0.35)).frame(width: 7, height: 7)
                            }
                        }
                        .accessibilityLabel("最近 7 天")
                    }
                }
            } header: {
                Text("今日习惯")
            } footer: {
                Text("点一下是做到了，再点一下是没做到。")
            }
        }
    }

    private func greeting() -> String {
        let h = Calendar.current.component(.hour, from: Date())
        if AppLanguage.currentIsEnglish {
            return h < 6 ? "Late night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"
        }
        return h < 6 ? "夜深了" : h < 11 ? "早上好" : h < 14 ? "中午好" : h < 18 ? "下午好" : "晚上好"
    }
}

struct InsightRow: View {
    @State private var habitTarget: IDBox?
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    var insight: Insight
    @State private var showEvidence = false

    var color: Color { insight.severity == "alert" ? .alertRed : insight.severity == "warn" ? .amber : .wechatLink }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Circle().fill(color).frame(width: 8, height: 8)
                Text("主动发现 · \(DateUtil.relative(String(insight.createdAt.prefix(10)), to: store.today))").font(.caption).foregroundStyle(.secondary)
            }
            ReviewMarkdown.inline(insight.title).font(.headline)
            ReviewMarkdown(insight.body).font(.subheadline).foregroundStyle(.secondary)
            if !insight.evidence.isEmpty {
                DisclosureGroup("依据（\(insight.evidence.count) 条记录）", isExpanded: $showEvidence) {
                    Bullets(items: insight.evidence).font(.footnote).foregroundStyle(.secondary).padding(.top, 4)
                }
                .font(.footnote).tint(.wechatLink)
            }
            HStack {
                if let a = insight.action {
                    Button(a.label) { perform(a) }.buttonStyle(.borderedProminent).controlSize(.small)
                }
                AsyncButton {
                    try await store.act("/insights/\(insight.id)", method: "PATCH", body: ["status": "dismissed"])
                } label: { Text(insight.action == nil ? "知道了" : "暂时忽略") }
                    .buttonStyle(.bordered).controlSize(.small)
            }
            .padding(.top, 2)
        }
        .padding(.vertical, 4)
        .sheet(item: $habitTarget) { HabitSheet(habitId: $0.id) }
    }

    private func perform(_ a: Insight.Action) {
        switch a.type {
        case "replan", "report":
            router.goalPath = a.targetId.map { [$0] } ?? []
            router.tab = .goals
        case "habit_redesign":
            habitTarget = a.targetId.map { IDBox(id: $0) }
        default:
            router.tab = .review
        }
    }
}

struct TaskRow: View {
    @EnvironmentObject var store: Store
    var task: GoalTask
    var goalTitle: String?

    var body: some View {
        let late = task.status == .todo && task.due < store.today
        HStack(alignment: .top, spacing: 12) {
            AsyncButton {
                try await store.act("/goals/\(task.goalId)/tasks/\(task.id)", method: "PATCH", body: ["status": task.status == .done ? "todo" : "done"])
            } label: { CheckCircle(status: task.status) }
                .buttonStyle(.plain)
                .disabled(task.isHistory)
            VStack(alignment: .leading, spacing: 2) {
                Text(task.title)
                    .strikethrough(task.status == .done)
                    .foregroundStyle(task.status == .done || task.isHistory ? .secondary : .primary)
                HStack(spacing: 8) {
                    Text(late ? "已过期 · \(DateUtil.relative(task.due, to: store.today))" : DateUtil.relative(task.due, to: store.today))
                        .foregroundStyle(late ? Color.alertRed : .secondary)
                    Text("\(task.estimateHours.formatted()) 小时")
                    if let goalTitle { Text(goalTitle).lineLimit(1) }
                    if task.dropped == true { Text("已移出计划") } else if task.isHistory { Text("已重新安排") } else if task.status == .skipped { Text("已跳过") }
                    if task.evidence != nil { Text("来自复盘").foregroundStyle(Color.wechatLink) }
                }
                .font(.footnote).foregroundStyle(.secondary)
                if let r = task.reason, task.status != .done {
                    Menu {
                        ForEach(Reasons.all, id: \.self) { k in
                            Button(Reasons.text[k] ?? k) {
                                Task { _ = try? await store.act("/goals/\(task.goalId)/tasks/\(task.id)/reason", body: ["reason": k]) }
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text("没做的原因：\(Reasons.text[r] ?? "其他")")
                            Image(systemName: "chevron.up.chevron.down").font(.caption2)
                        }
                        .font(.caption)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .foregroundStyle(Color.amber)
                        .background(Color.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                    }
                    .accessibilityLabel("修改没做的原因")
                    if let n = task.reasonNote, !n.isEmpty { Text("“\(n)”").font(.caption).foregroundStyle(.secondary) }
                }
            }
        }
        .swipeActions(edge: .trailing) {
            if task.status == .todo && !task.isHistory {
                AsyncButton {
                    try await store.act("/goals/\(task.goalId)/tasks/\(task.id)", method: "PATCH", body: ["status": "skipped"])
                } label: { Label("跳过", systemImage: "forward") }
                    .tint(.gray)
            }
        }
    }
}

private struct StreakSummarySheet: View {
    let state: AppState
    let today: String
    let streak: Int
    let activeDates: Set<String>
    let onStartReview: () -> Void
    @Environment(\.dismiss) private var dismiss

    private var recentDays: [String] {
        (-13...0).map { DateUtil.add(today, days: $0) }
    }

    private var completedTasksCount: Int {
        state.goals.reduce(0) { sum, g in
            sum + g.tasks.filter { $0.status == .done }.count
        }
    }

    private var reviewedToday: Bool {
        state.journals.contains(where: { $0.date == today })
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 14) {
                        Image(systemName: "flame.fill")
                            .font(.title2)
                            .foregroundStyle(.white)
                            .frame(width: 46, height: 46)
                            .background(streak > 0 ? Color.wechat : Color.secondary.opacity(0.4), in: RoundedRectangle(cornerRadius: 12))
                        VStack(alignment: .leading, spacing: 3) {
                            Text("连续坚持 \(streak) 天").font(.title3.bold())
                            Text(streak > 0 ? "每天完成任务、复盘或习惯打卡即可延续记录" : "完成今日复盘或打卡，点亮你的第一天")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }

                Section("最近 14 天节奏") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 7), spacing: 10) {
                        ForEach(recentDays, id: \.self) { day in
                            let done = activeDates.contains(day)
                            let isToday = day == today
                            VStack(spacing: 4) {
                                RoundedRectangle(cornerRadius: 8)
                                    .fill(done ? Color.wechat : Color.secondary.opacity(0.18))
                                    .frame(height: 30)
                                    .overlay {
                                        if isToday {
                                            RoundedRectangle(cornerRadius: 8)
                                                .stroke(Color.wechatInk, lineWidth: 1.5)
                                        }
                                    }
                                Text(String(day.suffix(2)))
                                    .font(.caption2.monospacedDigit())
                                    .foregroundStyle(isToday ? Color.wechatInk : .secondary)
                            }
                        }
                    }
                    .padding(.vertical, 6)
                }

                Section("累计统计") {
                    LabeledContent("活跃天数", value: "\(activeDates.count) 天")
                    LabeledContent("复盘日记", value: "\(state.journals.count) 篇")
                    LabeledContent("已完成任务", value: "\(completedTasksCount) 项")
                }

                if !reviewedToday {
                    Section {
                        Button {
                            onStartReview()
                        } label: {
                            HStack {
                                Spacer()
                                Label("去完成今日复盘", systemImage: "mic.fill").bold()
                                Spacer()
                            }
                        }
                        .listRowBackground(Color.wechat)
                        .foregroundStyle(.white)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("坚持记录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
    }
}

private struct RecoverySheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let goal: Goal
    let task: GoalTask
    @State private var date = Calendar.current.date(byAdding: .day, value: 1, to: Date())!
    @State private var editing = false

    var body: some View {
        let day = DateUtil.string(date)
        let others = (store.state?.goals ?? []).filter { $0.status == "active" }
            .flatMap { $0.activeTasks }.filter { $0.id != task.id && $0.status == .todo && $0.due == day }
        NavigationStack {
            Form {
                Section(task.title) {
                    DatePicker("安排到", selection: $date, in: Calendar.current.startOfDay(for: Date())..., displayedComponents: .date)
                    Text("当天另有 \(others.count) 项，改期后共 \((others.reduce(0.0) { $0 + $1.estimateHours } + task.estimateHours).formatted()) 小时")
                    ForEach(others) { item in Text(item.title).font(.footnote).foregroundStyle(.secondary) }
                    if goal.isFixed && day > goal.deadline {
                        Text("超过固定截止日，请换一天或减少计划范围。").foregroundStyle(Color.alertRed)
                    } else {
                        AsyncButton {
                            try await store.act("/goals/\(goal.id)/tasks/\(task.id)", method: "PATCH", body: ["due":day])
                            dismiss()
                        } label: { Text("确认改期") }
                    }
                }
                Button("调整每周强度或重排") { editing = true }
                AsyncButton {
                    try await store.act("/goals/\(goal.id)/tasks/\(task.id)/reason", body: ["reason":"no_time"])
                    dismiss()
                } label: { Text("只记录没时间，计划保持不变") }
            }
            .navigationTitle("换个时间").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("关闭") { dismiss() } }
            .sheet(isPresented: $editing, onDismiss: { dismiss() }) { EditGoalSheet(goal: goal) }
        }
    }
}
