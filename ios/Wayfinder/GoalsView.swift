import SwiftUI

struct GoalsView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    @State private var view = 0
    @State private var creating = false

    var body: some View {
        NavigationStack(path: $router.goalPath) {
            if let s = store.state {
                List {
                    if store.demo {
                        Section {
                            HStack(spacing: 8) {
                                Image(systemName: "eyes").foregroundStyle(Color.amber)
                                Text("当前正在浏览示例数据，操作不会影响你的真实计划").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Section {
                        Picker("", selection: $view) {
                            Text("目标").tag(0)
                            Text("习惯").tag(1)
                            Text("阶段总结").tag(2)
                        }
                        .pickerStyle(.segmented)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                    }
                    switch view {
                    case 0: goalList(s)
                    case 1: HabitsSection()
                    default: ReportsSection()
                    }
                }
                .listStyle(.insetGrouped)
                .navigationTitle("成长")
                .toolbar {
                    if view == 0 {
                        Button { creating = true } label: { Image(systemName: "plus") }.accessibilityLabel("新目标")
                    }
                }
                .navigationDestination(for: String.self) { id in GoalDetailView(goalId: id) }
                .sheet(isPresented: $creating) { NewGoalSheet() }
            }
        }
    }

    @ViewBuilder
    private func goalList(_ s: AppState) -> some View {
        if s.goals.isEmpty {
            Section {
                VStack(spacing: 8) {
                    Text("还没有目标").font(.headline)
                    Text("告诉我你想达成什么，我会先分析可行性，再拆成每周可以执行的任务。").font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button("设定目标") { creating = true }.buttonStyle(.borderedProminent).padding(.top, 4)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 16)
            }
        }
        ForEach(s.goals) { g in
            let p = g.progress(at: store.today)
            Section {
                NavigationLink(value: g.id) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 6) {
                            Tag(text: Labels.horizon[g.horizon] ?? "", color: .wechatInk)
                            if g.status != "active" { Tag(text: g.status == "paused" ? "已暂停" : "已完成") }
                            if g.pendingAdjustment != nil { Tag(text: "有待确认的调整", color: .amber) }
                            Spacer()
                            Text("截止 \(DateUtil.label(g.deadline))").font(.caption).foregroundStyle(.secondary)
                        }
                        Text(g.title).font(.headline)
                        ProgressBar(value: p.rate, marker: p.expected)
                        Text("已完成 \(Int(p.rate * 100))% · 竖线是此刻应完成的位置").font(.caption).foregroundStyle(.secondary)
                        if let j = lastMention(g, s.journals) {
                            Text("\(DateUtil.relative(j.date, to: store.today))复盘提到：\(j.events.first ?? j.summary)")
                                .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
        }
    }
}

struct NewGoalSheet: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var why = ""
    @State private var deadline = Calendar.current.date(byAdding: .month, value: 3, to: Date())!
    @State private var hours = 6.0
    @State private var hoursInitialized = false
    @State private var fixed = true
    @State private var suggestions: [GoalSuggestion]?

    private var profileBudget: Double {
        max(1, store.state?.profile.weeklyHours ?? 8)
    }

    private var activeUsedHours: Double {
        (store.state?.goals ?? []).filter { $0.status == "active" }.reduce(0) { $0 + $1.weeklyHours }
    }

    private var totalAfterAdd: Double { activeUsedHours + hours }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("越具体越好，例如“12 周后的雅思考到 7 分”", text: $title, axis: .vertical).lineLimit(2 ... 4)
                } header: { Text("你想达成什么") } footer: {
                    if store.account?.aiAvailable != true {
                        Text("云端 AI 暂不可用，将按规则生成计划。")
                    } else if store.account?.aiConsent != true {
                        Text("当前按规则生成计划，可在“我的”开启云端 AI。")
                    } else if !store.llm.enabled {
                        Text("当前 AI 额度已用完，将按规则生成计划。")
                    } else {
                        Text("优先使用云端 AI，若生成失败将使用规则方案。")
                    }
                }
                if suggestions?.isEmpty != true {
                    Section {
                        if let list = suggestions {
                            ForEach(list, id: \.self) { x in
                                Button {
                                    title = x.title
                                    fixed = x.deadlineType == "fixed"
                                    deadline = Calendar.current.date(byAdding: .day, value: x.weeks * 7, to: Date()) ?? deadline
                                } label: {
                                    HStack {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(x.title).foregroundStyle(.primary)
                                            ReviewMarkdown.inline(x.reason).font(.footnote).foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        if title == x.title { Image(systemName: "checkmark").foregroundStyle(Color.wechat) }
                                    }
                                }
                            }
                        } else {
                            HStack { ProgressView(); Text("正在根据你的情况推荐…").foregroundStyle(.secondary) }
                        }
                    } header: { Text("根据你的情况推荐") }
                }
                Section {
                    TextField("为什么想达成它（可选）", text: $why)
                } footer: { Text("在你动摇的时候，我会用它提醒你。") }
                Section {
                    Picker("这个日子能改吗", selection: $fixed) {
                        Text("不能改").tag(true)
                        Text("可以调整").tag(false)
                    }
                    .pickerStyle(.segmented)
                    DatePicker(fixed ? "考试 / 截止日期" : "计划完成日期", selection: $deadline, in: Date().addingTimeInterval(7 * 86400)..., displayedComponents: .date)
                    Stepper("每周投入 \(Int(hours)) 小时", value: $hours, in: 1 ... 30)
                    if totalAfterAdd > profileBudget {
                        Label {
                            Text("当前进行中目标已占 \(activeUsedHours.formatted()) 小时/周，加上本目标合计 \(totalAfterAdd.formatted()) 小时，超出你设定的每周 \(profileBudget.formatted()) 小时预算。")
                                .font(.footnote)
                        } icon: {
                            Image(systemName: "exclamationmark.triangle.fill")
                        }
                        .foregroundStyle(Color.amber)
                    }
                } footer: {
                    Text(fixed ? "考试、比赛这类日子不能改。落后时我会帮你缩小范围、保住核心任务，而不是往后推。每周投入按工作忙的时候算。" : "落后时可以把截止日往后顺延。每周投入按工作忙的时候算。")
                }
            }
            .onAppear {
                if !hoursInitialized {
                    hoursInitialized = true
                    let remaining = max(1, profileBudget - activeUsedHours)
                    hours = min(30, max(1, activeUsedHours > 0 ? remaining : profileBudget))
                }
            }
            .task {
                suggestions = (try? await store.api.request("/goals/suggestions?reservePlan=1", as: [GoalSuggestion].self)) ?? []
            }
            .navigationTitle("新目标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        let g: Goal = try await store.act("/goals", body: ["title": .s(title), "why": .s(why), "deadline": .s(DateUtil.string(deadline)), "deadlineType": .s(fixed ? "fixed" : "flexible"), "weeklyHours": .n(hours)] as [String: JSONValue], as: Goal.self)
                        dismiss()
                        router.goalPath = [g.id]
                    } label: { Text("生成计划").bold() }
                        .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }
}

struct GoalDetailView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    var goalId: String
    @State private var report: Report?
    @State private var addingTask = false
    @State private var confirmDone = false
    @State private var confirmDelete = false

    var body: some View {
        if let g = store.state?.goals.first(where: { $0.id == goalId }) {
            let p = g.progress(at: store.today)
            let missed = g.activeTasks.filter { $0.status == .skipped || ($0.status == .todo && $0.due < store.today) }.count
            List {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("进度 \(p.done)/\(p.total) 项 · 每周 \(g.weeklyHours.formatted()) 小时").font(.footnote).foregroundStyle(.secondary)
                            Spacer()
                            Text("\(g.isFixed ? "考试" : "截止") \(DateUtil.label(g.deadline))").font(.footnote).foregroundStyle(.secondary)
                        }
                        HStack(spacing: 8) {
                            Tag(text: g.isFixed ? "截止日不能改" : "截止日可以调整", color: g.isFixed ? .alertRed : .secondary)
                            AsyncButton {
                                try await store.act("/goals/\(g.id)", method: "PATCH", body: ["deadlineType": g.isFixed ? "flexible" : "fixed"])
                            } label: { Text(g.isFixed ? "改为可以调整" : "改为不能改").font(.footnote) }
                                .buttonStyle(.borderless)
                        }
                        Text("\(Int(p.rate * 100))%").font(.system(size: 34, weight: .bold, design: .rounded))
                        RouteChart(goal: g, today: store.today)
                    }
                    .padding(.vertical, 4)
                } footer: {
                    if let source = g.generationSource {
                        Text(source == "ai" ? "初始计划由云端 AI 生成" : "初始计划按规则生成")
                    }
                    if !g.why.isEmpty { Text("因为：\(g.why)") }
                }

                ForEach(g.milestones) { m in
                    let ts = g.tasks.filter { $0.milestoneId == m.id }
                    let cur = store.today >= m.start && store.today <= m.end
                    Section {
                        if ts.isEmpty { Text("推进中滚动规划").foregroundStyle(.secondary) }
                        ForEach(ts) { t in TaskRow(task: t) }
                    } header: {
                        HStack(spacing: 6) {
                            Image(systemName: store.today > m.end ? "checkmark.circle.fill" : cur ? "location.circle.fill" : "circle")
                                .foregroundStyle(store.today > m.end || cur ? Color.wechat : .secondary)
                            Text(m.title).textCase(nil)
                            Spacer()
                            Text("\(DateUtil.label(m.start))–\(DateUtil.label(m.end))")
                        }
                    }
                }

                if let adj = g.pendingAdjustment {
                    AdjustmentSection(goal: g, adj: adj)
                } else if g.status == "active" {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(missed > 0 ? "有 \(missed) 项任务没跟上" : "觉得计划不太顺手？").font(.headline)
                            Text(missed > 0 ? "可以让路书自动分析原因，也可以直接对话告诉我想怎么调" : "可以直接和路书对话，随时增删、拆分或挪动任务节奏").font(.subheadline).foregroundStyle(.secondary)
                        }
                        Button {
                            router.openPlanAdjust(goalId: g.id, goalTitle: g.title)
                        } label: {
                            Label("和路书对话调整计划", systemImage: "bubble.left.and.text.bubble.right")
                        }
                        AsyncButton {
                            try await store.act("/goals/\(g.id)/diagnose")
                        } label: { Label("分析原因并生成调整建议", systemImage: "wand.and.stars") }
                    }
                }

                FactorsSection(goalId: g.id)

                Section("可行性分析") {
                    HStack(spacing: 14) {
                        ScoreRing(score: g.feasibility.score)
                        VStack(alignment: .leading, spacing: 2) {
                            ReviewMarkdown.inline(g.feasibility.verdict).font(.headline)
                            Text("基于你的背景、可投入时间和同类目标的经验估算").font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    feas("有利条件", g.feasibility.strengths)
                    feas("需要补足", g.feasibility.gaps)
                    feas("风险", g.feasibility.risks)
                    if g.status == "active" {
                        Button {
                            router.openPlanAdjust(goalId: g.id, goalTitle: g.title)
                        } label: {
                            Label("对这个计划有想法？和路书聊聊怎么改", systemImage: "slider.horizontal.3")
                        }
                    }
                }

                let history = g.adjustments.filter { $0.status != "pending" }
                if !history.isEmpty {
                    Section("航线修正记录") {
                        ForEach(history) { a in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Tag(text: Labels.cause[a.diagnosis.cause] ?? "", color: .amber)
                                    Spacer()
                                    Text("\(DateUtil.label(String(a.createdAt.prefix(10)))) · \(a.status == "accepted" ? "已采纳" : "未采纳")").font(.caption).foregroundStyle(.secondary)
                                }
                                ReviewMarkdown.inline(a.proposal.summary)
                            }
                        }
                    }
                }

                Section {
                    ForEach(store.state!.reports.filter { $0.goalId == g.id }) { r in
                        Button { report = r } label: {
                            VStack(alignment: .leading) {
                                Text("\(DateUtil.label(r.from)) – \(DateUtil.label(r.to))").foregroundStyle(.primary)
                                ReviewMarkdown.inline("完成率 \(Int(r.completionRate * 100))% · \(r.gap)").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                    AsyncButton {
                        report = try await store.act("/goals/\(g.id)/report", as: Report.self)
                    } label: { Label("生成阶段总结", systemImage: "doc.text") }
                } header: { Text("阶段总结") }

                Section {
                    if g.status == "done" {
                        AsyncButton {
                            try await store.act("/goals/\(g.id)", method: "PATCH", body: ["status": "active"])
                        } label: { Text("恢复进行中") }
                    } else {
                        AsyncButton {
                            try await store.act("/goals/\(g.id)", method: "PATCH", body: ["status": g.status == "paused" ? "active" : "paused"])
                        } label: { Text(g.status == "paused" ? "恢复目标" : "暂停目标") }
                        Button("标记达成") { confirmDone = true }
                    }
                    Button("删除目标", role: .destructive) { confirmDelete = true }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle(g.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button { addingTask = true } label: { Image(systemName: "plus") }.accessibilityLabel("添加任务") }
            .sheet(item: $report) { r in ReportSheet(report: r, goalTitle: g.title) }
            .sheet(isPresented: $addingTask) { AddTaskSheet(goalId: g.id) }
            .confirmationDialog(
                p.done < p.total ? "当前仅完成 \(p.done)/\(p.total) 项任务，确定提前将「\(g.title)」标记为已达成？标记后将不再出现在“今日”页。" : "将「\(g.title)」标记为已达成？",
                isPresented: $confirmDone,
                titleVisibility: .visible
            ) {
                Button("标记达成") {
                    Task { _ = try? await store.act("/goals/\(g.id)", method: "PATCH", body: ["status": "done"]) }
                }
            }
            .confirmationDialog("删除目标「\(g.title)」及其所有任务和报告？", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("删除", role: .destructive) {
                    Task {
                        router.goalPath = []
                        _ = try? await store.act("/goals/\(g.id)", method: "DELETE")
                    }
                }
            }
        } else {
            ContentUnavailableView("目标不存在", systemImage: "questionmark.circle")
        }
    }

    @ViewBuilder
    private func feas(_ title: String, _ items: [String]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(.footnote).foregroundStyle(.secondary)
                Bullets(items: items).font(.subheadline)
            }
            .padding(.vertical, 2)
        }
    }
}

struct AdjustmentSection: View {
    @EnvironmentObject var store: Store
    var goal: Goal
    var adj: Adjustment
    @State private var showEvidence = false

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Tag(text: "主要原因：\(Labels.cause[adj.diagnosis.cause] ?? "")", color: .amber)
                ReviewMarkdown(adj.diagnosis.explanation)
                DisclosureGroup("依据", isExpanded: $showEvidence) {
                    Bullets(items: adj.diagnosis.evidence).font(.footnote).foregroundStyle(.secondary).padding(.top, 4)
                }
                .font(.footnote).tint(.wechatLink)
            }
            VStack(alignment: .leading, spacing: 8) {
                ReviewMarkdown(adj.proposal.summary).font(.headline)
                Bullets(items: adj.proposal.changes).font(.subheadline)
                if !adj.proposal.addTasks.isEmpty {
                    Text("将重新安排 \(adj.proposal.addTasks.count) 项任务").font(.footnote).foregroundStyle(.secondary)
                }
            }
            HStack {
                AsyncButton {
                    try await store.act("/goals/\(goal.id)/adjustments/\(adj.id)", body: ["accept": true])
                } label: { Text("采纳调整").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                AsyncButton {
                    try await store.act("/goals/\(goal.id)/adjustments/\(adj.id)", body: ["accept": false])
                } label: { Text("保持原计划").frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
            }
            .listRowSeparator(.hidden)
        } header: {
            Label("诊断结果 · \(adj.trigger)", systemImage: "sparkles").textCase(nil)
        }
    }
}

struct AddTaskSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var goalId: String
    @State private var title = ""
    @State private var due = Date()
    @State private var hours = 1.0

    private var goal: Goal? { store.state?.goals.first(where: { $0.id == goalId }) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("动词开头，例如“完成 3 组间歇跑”", text: $title)
                    if let g = goal, g.isFixed {
                        DatePicker("日期", selection: $due, in: ...DateUtil.parse(g.deadline), displayedComponents: .date)
                    } else {
                        DatePicker("日期", selection: $due, displayedComponents: .date)
                    }
                    Stepper("预计 \(hours.formatted()) 小时", value: $hours, in: 0.5 ... 8, step: 0.5)
                } footer: {
                    if let g = goal, g.isFixed {
                        Text("该目标截止日固定为 \(g.deadline)，任务日期不能晚于截止日。")
                    }
                }
            }
            .onAppear {
                if let g = goal, g.isFixed {
                    let limit = DateUtil.parse(g.deadline)
                    if due > limit { due = limit }
                }
            }
            .navigationTitle("添加任务")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        try await store.act("/goals/\(goalId)/tasks", body: ["title": .s(title), "due": .s(DateUtil.string(due)), "estimateHours": .n(hours)] as [String: JSONValue])
                        dismiss()
                    } label: { Text("添加").bold() }
                        .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .presentationDetents([.medium])
    }
}

struct ReportSheet: View {
    @Environment(\.dismiss) private var dismiss
    var report: Report
    var goalTitle: String

    var body: some View {
        NavigationStack {
            List {
                Section {
                    LabeledContent("期间完成率（按原计划）", value: "\(Int(report.completionRate * 100))%（\(report.doneCount)/\(report.totalCount) 项）")
                    if let o = report.overallRate {
                        LabeledContent((report.adjustedCount ?? 0) > 0 ? "整体进度（按调整后的计划）" : "整体进度", value: "\(Int(o * 100))%")
                    }
                    LabeledContent("此时应完成", value: "\(Int(report.expectedRate * 100))%")
                } footer: { Text("\(goalTitle) · \(DateUtil.label(report.from)) – \(DateUtil.label(report.to))") }
                Section("与预期的差距") { ReviewMarkdown(report.gap) }
                Section("已取得的成果") {
                    if report.achievements.isEmpty { Text("这段时间还没有完成的任务。").foregroundStyle(.secondary) }
                    ForEach(report.achievements, id: \.self) { ReviewMarkdown($0) }
                }
                Section("主要障碍") { ForEach(report.obstacles, id: \.self) { ReviewMarkdown($0) } }
                Section("下一阶段建议") { ForEach(report.suggestions, id: \.self) { ReviewMarkdown($0) } }
                if let qs = report.quotes, !qs.isEmpty {
                    Section("这段时间你在复盘里说") {
                        ForEach(qs, id: \.self) { q in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("“\(q.text)”")
                                Text(DateUtil.label(q.date)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("阶段总结")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
        }
    }
}

struct ReportsSection: View {
    @EnvironmentObject var store: Store
    @State private var open: Report?

    var body: some View {
        let s = store.state!
        Section {
            if s.reports.isEmpty { Text("还没有阶段总结。在目标详情里生成，或者等阶段结束时我来提醒你。").foregroundStyle(.secondary) }
            ForEach(s.reports) { r in
                Button { open = r } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.goals.first { $0.id == r.goalId }?.title ?? "").foregroundStyle(.primary)
                        Text("\(DateUtil.label(r.from)) – \(DateUtil.label(r.to)) · 完成率 \(Int(r.completionRate * 100))%").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .sheet(item: $open) { r in ReportSheet(report: r, goalTitle: s.goals.first { $0.id == r.goalId }?.title ?? "") }
    }
}

// MARK: - 习惯

struct HabitsSection: View {
    @EnvironmentObject var store: Store
    @State private var open: String?
    @State private var adding = false

    var body: some View {
        let s = store.state!
        Section {
            ForEach(s.habits) { h in
                Button { open = h.id } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(h.title).foregroundStyle(.primary)
                            Spacer()
                            Text("近 14 天 \(h.logs.filter { $0.done && DateUtil.diff(store.today, $0.date) < 14 }.count) 次").font(.footnote).foregroundStyle(.secondary)
                        }
                        HStack(spacing: 4) {
                            ForEach(-13 ... 0, id: \.self) { off in
                                let l = h.logs.first { $0.date == DateUtil.add(store.today, days: off) }
                                RoundedRectangle(cornerRadius: 3).fill(l == nil ? Color(.systemGray5) : l!.done ? Color.wechat : Color.alertRed.opacity(0.35)).frame(width: 14, height: 14)
                            }
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            Button { adding = true } label: { Label("新习惯", systemImage: "plus") }
        } footer: {
            Text("我不只记录你有没有做到，还会结合作息和日记分析为什么没做到，帮你把习惯重新设计得更容易坚持。")
        }
        .sheet(item: Binding(get: { open.map { IDBox(id: $0) } }, set: { open = $0?.id })) { b in HabitSheet(habitId: b.id) }
        .sheet(isPresented: $adding) { NewHabitSheet() }
    }
}

struct IDBox: Identifiable { var id: String }

struct HabitSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var habitId: String
    @State private var value = ""

    var body: some View {
        NavigationStack {
            if let h = store.state?.habits.first(where: { $0.id == habitId }) {
                let log = h.logs.first { $0.date == store.today }
                List {
                    Section {
                        TextField("实际情况（可选），例如 07:40", text: $value)
                        HStack {
                            AsyncButton {
                                try await store.act("/habits/\(h.id)/log", body: ["date": .s(store.today), "done": .b(true), "value": .s(value)] as [String: JSONValue])
                            } label: { Text("做到了").frame(maxWidth: .infinity) }
                                .buttonStyle(.borderedProminent).tint(log?.done == true ? .wechat : .gray)
                            AsyncButton {
                                try await store.act("/habits/\(h.id)/log", body: ["date": .s(store.today), "done": .b(false), "value": .s(value)] as [String: JSONValue])
                            } label: { Text("没做到").frame(maxWidth: .infinity) }
                                .buttonStyle(.bordered)
                        }
                        .listRowSeparator(.hidden)
                    } header: { Text("今天") } footer: { Text("触发场景：\(h.cue.isEmpty ? "未设置" : h.cue) · 标准：\(h.target.isEmpty ? "完成即可" : h.target)") }

                    Section("最近记录") {
                        ForEach(h.logs.sorted { $0.date > $1.date }.prefix(7), id: \.date) { l in
                            LabeledContent(DateUtil.label(l.date)) {
                                VStack(alignment: .trailing, spacing: 1) {
                                    Text((l.done ? "做到了" : "没做到") + (l.value.map { " · \($0)" } ?? "") + (l.source == "journal" ? " · 来自复盘" : "")).foregroundStyle(l.done ? Color.secondary : Color.alertRed)
                                    if let j = store.state?.journals.first(where: { $0.date == l.date }) {
                                        Text("当天\(Labels.mood[j.mood]) · 压力 \(j.stress)/5").font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }

                    Section {
                        if let r = h.redesigns.first {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("分析").font(.footnote).foregroundStyle(.secondary)
                                Bullets(items: r.analysis).font(.subheadline)
                            }
                            VStack(alignment: .leading, spacing: 6) {
                                Text("新的方案").font(.footnote).foregroundStyle(.secondary)
                                Bullets(items: r.plan).font(.subheadline)
                            }
                            if r.newTarget != nil || r.newCue != nil {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("采用后，这个习惯会变成").font(.footnote).foregroundStyle(.secondary)
                                    if let t = r.newTitle { Text("习惯：\(t)") }
                                    if let t = r.newTarget { Text("标准：\(t)") }
                                    if let c = r.newCue { Text("触发：\(c)") }
                                }
                                .font(.subheadline)
                                if let at = r.appliedAt {
                                    Label("已于 \(DateUtil.label(String(at.prefix(10)))) 采用", systemImage: "checkmark.circle.fill").foregroundStyle(Color.wechatInk)
                                } else {
                                    AsyncButton {
                                        try await store.act("/habits/\(h.id)/redesign/apply")
                                    } label: { Text("采用这个方案").frame(maxWidth: .infinity) }
                                        .buttonStyle(.borderedProminent)
                                }
                            }
                        }
                        AsyncButton {
                            try await store.act("/habits/\(h.id)/redesign")
                        } label: { Label(h.redesigns.isEmpty ? "分析并重新设计" : "再分析一次", systemImage: "wand.and.stars") }
                    } header: { Text("重新设计") } footer: { Text("连续做不到时，与其加更多提醒，不如把习惯设计得更容易做到。") }

                    Section {
                        AsyncButton(role: .destructive) {
                            try await store.act("/habits/\(h.id)", method: "DELETE")
                            dismiss()
                        } label: { Text("删除习惯") }
                    }
                }
                .navigationTitle(h.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("完成") { dismiss() } }
                .onAppear { value = log?.value ?? "" }
            }
        }
    }
}

struct NewHabitSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var cue = ""
    @State private var target = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField("习惯，例如：早上 7:00 起床", text: $title)
                TextField("在什么时候做，例如：刷完牙之后", text: $cue)
                TextField("怎样算做到，例如：07:00 前起床", text: $target)
            }
            .navigationTitle("新习惯")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        try await store.act("/habits", body: ["title": title, "cue": cue, "target": target])
                        dismiss()
                    } label: { Text("创建").bold() }
                        .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .presentationDetents([.medium])
    }
}


/// 最近一次和这个目标有关的复盘
func lastMention(_ g: Goal, _ journals: [JournalEntry]) -> JournalEntry? {
    journals.first { j in j.taskUpdates.contains { $0.goalId == g.id } || g.tasks.contains { $0.evidence == j.id } }
}

/// 最近几周哪些生活因素影响了这个目标（来自记录）
struct FactorsSection: View {
    @EnvironmentObject var store: Store
    var goalId: String
    @State private var items: [Factor] = []

    var body: some View {
        Group {
            if !items.isEmpty {
                Section {
                    ForEach(items, id: \.self) { f in LabeledContent(f.label, value: f.detail) }
                } header: { Text("影响因素") } footer: { Text("来自近四周的复盘。") }
            }
        }
        .task(id: store.state?.journals.count) {
            items = (try? await store.api.request("/goals/\(goalId)/factors", as: [Factor].self)) ?? []
        }
    }
}
