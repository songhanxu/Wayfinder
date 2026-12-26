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
                            Text("日程").tag(1)
                            Text("习惯").tag(2)
                            Text("总结").tag(3)
                        }
                        .pickerStyle(.segmented)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                    }
                    switch view {
                    case 0: goalList(s)
                    case 1: ScheduleBudgetSection(state: s)
                    case 2: HabitsSection()
                    default: ReportsSection()
                    }
                }
                .listStyle(.insetGrouped)
                .navigationTitle(L("计划", "Plan"))
                .toolbar {
                    if view == 0 || view == 1 {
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
    var initialTitle: String = ""
    @State private var title = ""
    @State private var why = ""
    @State private var extraContext = ""
    @State private var deadline = Calendar.current.date(byAdding: .month, value: 3, to: Date())!
    @State private var hours = 6.0
    @State private var hoursInitialized = false
    @State private var fixed = true
    @State private var suggestions: [GoalSuggestion]?
    @State private var previewGoal: Goal?
    @State private var askAI = false

    private var profileBudget: Double {
        max(1, store.state?.profile.weeklyHours ?? 8)
    }

    private var activeUsedHours: Double {
        (store.state?.goals ?? []).filter { $0.status == "active" }.reduce(0) { $0 + $1.weeklyHours }
    }

    private var totalAfterAdd: Double { activeUsedHours + hours }

    private var dynamicPromptPlaceholder: String {
        if title.contains("跳槽") || title.contains("求职") || title.contains("面试") {
            return "目标岗位、当前准备进度或瓶颈（可选）"
        }
        if title.contains("考") || title.contains("雅思") || title.contains("托福") || title.contains("证") {
            return "当前基础和目标分数（可选）"
        }
        if title.contains("减") || title.contains("健身") || title.contains("跑") || title.contains("身体") {
            return "当前状态、运动基础或场地条件（可选）"
        }
        if title.contains("存") || title.contains("储蓄") || title.contains("理财") {
            return "目标金额与每月可结余（可选）"
        }
        return "当前基础、已有条件或时间限制（可选）"
    }

    private var combinedWhy: String {
        [why.trimmingCharacters(in: .whitespacesAndNewlines), extraContext.trimmingCharacters(in: .whitespacesAndNewlines)]
            .filter { !$0.isEmpty }
            .joined(separator: "；")
    }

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
                    TextField(dynamicPromptPlaceholder, text: $extraContext, axis: .vertical).lineLimit(1 ... 3)
                } header: { Text("背景补充") } footer: { Text("补充关键背景能让第一份计划更贴合你，在你动摇时我也会提醒你。") }
                Section {
                    Picker("这个日子能改吗", selection: $fixed) {
                        Text("不能改").tag(true)
                        Text("可以调整").tag(false)
                    }
                    .pickerStyle(.segmented)
                    DatePicker(fixed ? "考试 / 截止日期" : "计划完成日期", selection: $deadline, in: Date().addingTimeInterval(86400)..., displayedComponents: .date)
                    Stepper("每周投入 \(Int(hours)) 小时", value: $hours, in: 1 ... 40)
                    if let profile = store.state?.profile {
                        NavigationLink("每周可用时间与休假") { AvailabilityView(profile: profile) }
                    }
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
                if title.isEmpty && !initialTitle.isEmpty { title = initialTitle }
                if !hoursInitialized {
                    hoursInitialized = true
                    let remaining = max(1, profileBudget - activeUsedHours)
                    hours = min(40, max(1, activeUsedHours > 0 ? remaining : profileBudget))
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
                        if let info = store.account, info.aiAvailable == true, info.aiConsent != true, info.aiDecided == false {
                            askAI = true
                            return
                        }
                        previewGoal = try await store.api.request("/goals/preview", body: ["title": .s(title), "why": .s(combinedWhy), "deadline": .s(DateUtil.string(deadline)), "deadlineType": .s(fixed ? "fixed" : "flexible"), "weeklyHours": .n(hours)] as [String: JSONValue], as: Goal.self)
                    } label: { Text("预览计划").bold() }
                        .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .sheet(isPresented: $askAI) {
                if let info = store.account { AIChoiceView(info: info) { askAI = false } }
            }
            .sheet(item: $previewGoal) { initial in
                GoalPreviewSheet(
                    initial: initial,
                    onRegenerate: { nextHours in
                        hours = nextHours
                        return try await store.api.request("/goals/preview", body: ["title": .s(title), "why": .s(combinedWhy), "deadline": .s(DateUtil.string(deadline)), "deadlineType": .s(fixed ? "fixed" : "flexible"), "weeklyHours": .n(nextHours)] as [String: JSONValue], as: Goal.self)
                    },
                    onConfirmed: { saved in
                        previewGoal = nil
                        dismiss()
                        router.goalPath = []
                        router.tab = .today
                    }
                )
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
    @State private var editingGoal = false
    @State private var editingTask: GoalTask?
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

                Section {
                    NavigationLink {
                        ResultsView(goal: g)
                    } label: {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("实际成果 · \(g.results?.first?.value ?? "尚未测量")")
                            Text("起点 \(g.baseline?.isEmpty == false ? g.baseline! : "未设置") → 目标 \(g.targetResult?.isEmpty == false ? g.targetResult! : "未设置")")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Button("调整时间、重排或查看历史") { editingGoal = true }
                    if store.account?.canChat == true {
                        Button("和路书对话调整计划") { router.openPlanAdjust(goalId: g.id, goalTitle: g.title) }
                    }
                }
                ForEach(g.milestones) { m in
                    let ts = g.tasks.filter { $0.milestoneId == m.id }
                    let cur = store.today >= m.start && store.today <= m.end
                    Section {
                        if ts.isEmpty { Text("推进中滚动规划").foregroundStyle(.secondary) }
                        ForEach(ts) { t in
                            TaskRow(task: t)
                                .swipeActions(edge: .trailing) {
                                    AsyncButton(role: .destructive) {
                                        try await store.act("/goals/\(g.id)/tasks/\(t.id)", method: "DELETE")
                                    } label: { Label("删除", systemImage: "trash") }
                                    Button {
                                        editingTask = t
                                    } label: { Label("编辑", systemImage: "pencil") }
                                    .tint(.blue)
                                }
                                .contextMenu {
                                    Button { editingTask = t } label: { Label("编辑任务", systemImage: "pencil") }
                                    Button(role: .destructive) {
                                        Task { _ = try? await store.act("/goals/\(g.id)/tasks/\(t.id)", method: "DELETE") }
                                    } label: { Label("删除任务", systemImage: "trash") }
                                }
                        }
                    } header: {
                        HStack(spacing: 6) {
                            Image(systemName: !ts.isEmpty && ts.allSatisfy({ $0.status == .done }) ? "checkmark.circle.fill" : cur ? "location.circle.fill" : "circle")
                                .foregroundStyle(cur ? Color.wechat : .secondary)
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
                            Text("分析近期进展，先看看可以怎么调整。").font(.subheadline).foregroundStyle(.secondary)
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
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { editingGoal = true } label: { Image(systemName: "pencil") }.accessibilityLabel("编辑目标")
                    Button { addingTask = true } label: { Image(systemName: "plus") }.accessibilityLabel("添加任务")
                }
            }
            .sheet(item: $report) { r in ReportSheet(report: r, goalTitle: g.title) }
            .sheet(isPresented: $addingTask) { AddTaskSheet(goalId: g.id) }
            .sheet(isPresented: $editingGoal) { EditGoalSheet(goal: g) }
            .sheet(item: $editingTask) { t in EditTaskSheet(goal: g, task: t) }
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

private struct ScheduleBudgetSection: View {
    @EnvironmentObject var store: Store
    var state: AppState

    private var activeGoals: [Goal] { state.goals.filter { $0.status == "active" } }
    private var budget: Double { max(1, state.profile.weeklyHours) }
    private var used: Double {
        let start = DateUtil.weekStart(store.today)
        let end = DateUtil.add(start, days: 6)
        var total = 0.0
        for goal in activeGoals {
            for task in goal.activeTasks {
                let date = task.doneAt ?? task.due
                if task.status == .todo && task.due <= end { total += task.estimateHours }
                if task.status == .done && date >= start && date <= end { total += task.estimateHours }
            }
        }
        return total
    }
    private var overBudget: Bool { used > budget }

    private var upcomingDays: [(day: String, items: [(Goal, GoalTask)])] {
        let endDay = DateUtil.add(store.today, days: 13)
        var map: [String: [(Goal, GoalTask)]] = [:]
        for g in activeGoals {
            for t in g.activeTasks where t.status == .todo && t.due >= store.today && t.due <= endDay {
                map[t.due, default: []].append((g, t))
            }
        }
        return map.keys.sorted().map { d in (d, map[d] ?? []) }
    }

    var body: some View {
        Section {
            NavigationLink("可用时间与休假") { AvailabilityView(profile: state.profile) }
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("本周负荷 · 含积压及已做").font(.headline)
                    Spacer()
                    Text("\(used.formatted()) / \(budget.formatted()) 小时")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(overBudget ? Color.alertRed : Color.wechatInk)
                }
                ProgressBar(value: min(1.0, used / budget), marker: 1.0)
                if overBudget {
                    Label("本周估时超出预算 \((used - budget).formatted()) 小时/周，建议调低部分目标强度或暂停次要目标。", systemImage: "exclamationmark.triangle.fill")
                        .font(.caption)
                        .foregroundStyle(Color.amber)
                } else {
                    Text("当前每周剩余可分配时间 \((budget - used).formatted()) 小时。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)

            ForEach(activeGoals) { g in
                NavigationLink(value: g.id) {
                    HStack {
                        Text(g.title).lineLimit(1)
                        Spacer()
                        Text("\(g.weeklyHours.formatted()) 小时/周").font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
        } header: {
            Text("全局时间预算")
        }

        if upcomingDays.isEmpty {
            Section("未来 14 天日程") {
                Text("未来 14 天暂无已排期任务。").foregroundStyle(.secondary)
            }
        } else {
            ForEach(upcomingDays, id: \.day) { bucket in
                let totalH = bucket.items.reduce(0.0) { $0 + $1.1.estimateHours }
                Section {
                    ForEach(bucket.items, id: \.1.id) { g, t in
                        TaskRow(task: t, goalTitle: activeGoals.count > 1 ? g.title : nil)
                    }
                } header: {
                    HStack {
                        Text("\(DateUtil.relative(bucket.day, to: store.today)) · \(DateUtil.label(bucket.day)) \(DateUtil.weekday(bucket.day))")
                        Spacer()
                        Text("\(bucket.items.count) 项 · \(totalH.formatted())h")
                    }
                }
            }
        }
    }
}

private struct GoalPreviewSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State var draft: Goal
    @State private var editingPreview: GoalTask?
    var onRegenerate: (Double) async throws -> Goal
    var onConfirmed: (Goal) -> Void
    @State private var busy = false
    @State private var error: String?

    init(initial: Goal, onRegenerate: @escaping (Double) async throws -> Goal, onConfirmed: @escaping (Goal) -> Void) {
        self._draft = State(initialValue: initial)
        self.onRegenerate = onRegenerate
        self.onConfirmed = onConfirmed
    }

    var body: some View {
        NavigationStack {
            List {
                if let error {
                    Section {
                        Text(error).font(.footnote).foregroundStyle(Color.alertRed)
                    }
                }

                Section {
                    HStack(spacing: 14) {
                        ScoreRing(score: draft.feasibility.score)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(draft.title).font(.headline)
                            ReviewMarkdown.inline(draft.feasibility.verdict).font(.subheadline).foregroundStyle(.secondary)
                            Text("截止 \(DateUtil.label(draft.deadline)) · 每周 \(draft.weeklyHours.formatted()) 小时 · 共 \(draft.tasks.count) 项任务")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)

                    ForEach(draft.feasibility.risks, id: \.self) { risk in
                        Text(risk).font(.footnote).foregroundStyle(.secondary)
                    }
                    HStack(spacing: 10) {
                        Button {
                            regenerate(hours: max(1, draft.weeklyHours - 2))
                        } label: {
                            Label("降低强度", systemImage: "tortoise").font(.footnote).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .disabled(busy || draft.weeklyHours <= 1)

                        Button {
                            regenerate(hours: draft.weeklyHours)
                        } label: {
                            Label("重新生成", systemImage: "arrow.clockwise").font(.footnote).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .disabled(busy)
                    }
                    .listRowSeparator(.hidden)
                } header: {
                    Text("计划预览")
                } footer: {
                    Text(draft.tasks.isEmpty ? "请重新生成，至少保留一项任务。" : "确认前可以左滑删减不需要的任务，也可以降低每周强度重新排期。")
                }

                ForEach(draft.milestones) { m in
                    let ts = draft.tasks.filter { $0.milestoneId == m.id }
                    Section {
                        if ts.isEmpty {
                            Text("本阶段暂无具体任务").foregroundStyle(.secondary)
                        }
                        ForEach(ts) { t in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(t.title)
                                    Text("\(DateUtil.label(t.due)) · \(t.estimateHours.formatted()) 小时")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("编辑") { editingPreview = t }.buttonStyle(.borderless)
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    draft.tasks.removeAll { $0.id == t.id }
                                } label: { Label("移除", systemImage: "trash") }
                            }
                        }
                    } header: {
                        HStack {
                            Text(m.title)
                            Spacer()
                            Text("\(DateUtil.label(m.start))–\(DateUtil.label(m.end))")
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .sheet(item: $editingPreview) { task in
                PreviewTaskEditor(task: task, deadline: draft.deadline) { edited in
                    guard let i = draft.tasks.firstIndex(where: { $0.id == edited.id }) else { return }
                    draft.tasks[i] = edited
                    if let m = draft.milestones.first(where: { $0.start <= edited.due && $0.end >= edited.due }) {
                        draft.tasks[i].milestoneId = m.id
                    }
                    draft.tasks.sort { $0.due < $1.due }
                }
            }
            .navigationTitle("确认你的计划")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("返回修改") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        busy = true
                        defer { busy = false }
                        let saved: Goal = try await store.act("/goals/confirm", body: draft, as: Goal.self)
                        onConfirmed(saved)
                    } label: { Text("确认执行").bold() }
                        .disabled(busy || draft.tasks.isEmpty)
                }
            }
        }
    }

    private func regenerate(hours: Double) {
        busy = true
        error = nil
        Task {
            do {
                draft = try await onRegenerate(hours)
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}

struct EditGoalSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var goal: Goal
    @State private var title: String
    @State private var why: String
    @State private var deadline: Date
    @State private var fixed: Bool
    @State private var hours: Double
    private struct Change: Decodable {
        let previewId: String
        let reply: String
    }
    @State private var change: Change?
    @State private var history: [String] = []

    private func preview(_ regenerate: Bool) async throws {
        change = try await store.call("/goals/\(goal.id)/edit-preview", body: [
            "title": .s(title), "why": .s(why), "deadline": .s(DateUtil.string(deadline)),
            "deadlineType": .s(fixed ? "fixed" : "flexible"), "weeklyHours": .n(hours),
            "regenerate": .b(regenerate)
        ] as [String: JSONValue], as: Change.self)
    }
    @State private var error: String?

    init(goal: Goal) {
        self.goal = goal
        _title = State(initialValue: goal.title)
        _why = State(initialValue: goal.why)
        _deadline = State(initialValue: DateUtil.parse(goal.deadline))
        _fixed = State(initialValue: goal.isFixed)
        _hours = State(initialValue: goal.weeklyHours)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("目标信息") {
                    TextField("目标名称", text: $title)
                    TextField("动机或背景（可选）", text: $why, axis: .vertical).lineLimit(2 ... 4)
                }
                Section("节奏与截止日") {
                    Picker("截止方式", selection: $fixed) {
                        Text("固定日期").tag(true)
                        Text("可以调整").tag(false)
                    }
                    .pickerStyle(.segmented)
                    DatePicker("截止日期", selection: $deadline, in: Date().addingTimeInterval(86400)..., displayedComponents: .date)
                    Stepper("每周投入 \(Int(hours)) 小时", value: $hours, in: 1 ... 40)
                }
                Section {
                    AsyncButton { try await preview(true) } label: { Text("预览重新生成的计划") }
                } footer: {
                    Text("保留已完成、已跳过和手动新增的任务。超出新期限的手动任务请先改期。")
                }
                if !history.isEmpty {
                    Section("调整历史 · 最近在前") {
                        AsyncButton {
                            change = try await store.call("/goals/\(goal.id)/undo-preview", body: [String:String](), as: Change.self)
                        } label: { Text("预览撤销上次调整") }
                        ForEach(history.indices, id: \.self) { i in
                            DisclosureGroup("调整记录 \(history.count - i)") { Text(history[i]).font(.footnote) }
                        }
                    }
                }
                if let error {
                    Section { Text(error).font(.footnote).foregroundStyle(Color.alertRed) }
                }
            }
            .navigationTitle("编辑目标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton { try await preview(false) } label: { Text("预览修改").bold() }
                        .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .task {
                history = (try? await store.api.request("/goals/\(goal.id)/history", as: [String].self)) ?? []
            }
            .sheet(isPresented: Binding(get: { change != nil }, set: { if !$0 { change = nil } })) {
                if let change {
                    NavigationStack {
                        ScrollView { Text(change.reply).frame(maxWidth: .infinity, alignment: .leading).padding() }
                            .navigationTitle("核对调整")
                            .navigationBarTitleDisplayMode(.inline)
                            .toolbar {
                                ToolbarItem(placement: .cancellationAction) { Button("返回") { self.change = nil } }
                                ToolbarItem(placement: .confirmationAction) {
                                    AsyncButton {
                                        try await store.act("/plan/decision", body: ["previewId": .s(change.previewId), "accept": .b(true)] as [String: JSONValue])
                                        self.change = nil
                                        dismiss()
                                    } label: { Text("确认生效") }
                                }
                            }
                    }
                }
            }
        }
    }
}

struct EditTaskSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var goal: Goal
    var task: GoalTask
    @State private var title: String
    @State private var due: Date
    @State private var hours: Double
    @State private var status: TaskStatus
    @State private var error: String?

    init(goal: Goal, task: GoalTask) {
        self.goal = goal
        self.task = task
        _title = State(initialValue: task.title)
        _due = State(initialValue: DateUtil.parse(task.due))
        _hours = State(initialValue: task.estimateHours)
        _status = State(initialValue: task.status)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("任务名称", text: $title)
                    if goal.isFixed {
                        DatePicker("日期", selection: $due, in: ...DateUtil.parse(goal.deadline), displayedComponents: .date)
                    } else {
                        DatePicker("日期", selection: $due, displayedComponents: .date)
                    }
                    Stepper("预计 \(hours.formatted()) 小时", value: $hours, in: 0.5 ... 8, step: 0.5)
                    Picker("状态", selection: $status) {
                        Text("待办").tag(TaskStatus.todo)
                        Text("已完成").tag(TaskStatus.done)
                        Text("已跳过").tag(TaskStatus.skipped)
                    }
                }
                Section {
                    AsyncButton(role: .destructive) {
                        try await store.act("/goals/\(goal.id)/tasks/\(task.id)", method: "DELETE")
                        dismiss()
                    } label: { Text("删除该任务") }
                }
                if let error {
                    Section { Text(error).font(.footnote).foregroundStyle(Color.alertRed) }
                }
            }
            .navigationTitle("编辑任务")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        error = nil
                        do {
                            try await store.act("/goals/\(goal.id)/tasks/\(task.id)", method: "PATCH", body: [
                                "title": .s(title.trimmingCharacters(in: .whitespacesAndNewlines)),
                                "due": .s(DateUtil.string(due)),
                                "estimateHours": .n(hours),
                                "status": .s(status.rawValue),
                            ] as [String: JSONValue])
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    } label: { Text("保存").bold() }
                        .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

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
    @State private var days = Set(1...7)
    @State private var goalId = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField("习惯，例如：早上 7:00 起床", text: $title)
                TextField("在什么时候做，例如：刷完牙之后", text: $cue)
                DayPicker(days: $days)
                Picker("关联目标", selection: $goalId) {
                    Text("独立习惯").tag("")
                    ForEach(store.state?.goals ?? []) { g in Text(g.title).tag(g.id) }
                }
                TextField("怎样算做到，例如：07:00 前起床", text: $target)
            }
            .navigationTitle("新习惯")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        try await store.act("/habits", body: ["title": .s(title), "cue": .s(cue), "target": .s(target), "goalId": .s(goalId), "weekdays": .a(days.sorted().map { .n(Double($0)) })] as [String:JSONValue])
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

private struct DayPicker: View {
    @Binding var days: Set<Int>
    var body: some View {
        HStack {
            ForEach(1...7, id: \.self) { day in
                let name = ["一","二","三","四","五","六","日"][day - 1]
                Button {
                    if days.contains(day) {
                        if days.count > 1 { days.remove(day) }
                    } else { days.insert(day) }
                } label: {
                    Text(name).font(.subheadline).frame(maxWidth: .infinity, minHeight: 36)
                        .background(days.contains(day) ? Color.wechat.opacity(0.16) : Color.clear, in: Circle())
                        .foregroundStyle(days.contains(day) ? Color.wechatInk : Color.secondary)
                }
                .buttonStyle(.plain).accessibilityLabel("星期" + name)
                .accessibilityValue(days.contains(day) ? "已选择" : "休息")
            }
        }
    }
}

private struct AvailabilityView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var days: Set<Int>
    @State private var window: String
    @State private var away: Bool
    @State private var until: Date
    init(profile: Profile) {
        _days = State(initialValue: Set(profile.availableDays ?? Array(1...7)))
        _window = State(initialValue: profile.timeWindow ?? "")
        let date = profile.awayUntil.map { DateUtil.parse($0) } ?? Date()
        _away = State(initialValue: profile.awayUntil != nil && date >= Calendar.current.startOfDay(for: Date()))
        _until = State(initialValue: date)
    }
    var body: some View {
        Form {
            Section("每周可用日") {
                DayPicker(days: $days)
                TextField("时段偏好，如工作日晚上（供 AI 参考）", text: $window)
            }
            Section {
                Toggle("暂时休假", isOn: $away)
                if away {
                    DatePicker("休假至（含当天）", selection: $until, in: Calendar.current.startOfDay(for: Date())..., displayedComponents: .date)
                }
            } footer: { Text("对新计划、重新生成和后续续排生效。已有任务保持原安排，可在目标详情预览重排。") }
        }
        .navigationTitle("可用时间")
        .toolbar {
            AsyncButton {
                try await store.act("/profile", method:"PUT", body:[
                    "availableDays": .a(days.sorted().map { .n(Double($0)) }),
                    "timeWindow": .s(window), "awayUntil": .s(away ? DateUtil.string(until) : "")
                ] as [String: JSONValue])
                dismiss()
            } label: { Text("保存") }
        }
    }
}

private struct ResultsView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let goal: Goal
    @State private var baseline: String
    @State private var target: String
    @State private var value = ""
    init(goal: Goal) {
        self.goal = goal
        _baseline = State(initialValue: goal.baseline ?? "")
        _target = State(initialValue: goal.targetResult ?? "")
    }
    var body: some View {
        Form {
            Section("如何判断目标达成") {
                TextField("起点，例如雅思 5.5 分", text: $baseline)
                TextField("目标，例如 7 分、跑进 30 分钟", text: $target)
            }
            Section("新增成果") { TextField("本次测量或交付成果", text: $value, axis: .vertical) }
            Section("历史成果") {
                let history = goal.results ?? []
                if history.isEmpty { Text("还没有记录").foregroundStyle(.secondary) }
                ForEach(history.indices, id: \.self) { i in
                    LabeledContent(history[i].date, value: history[i].value)
                }
            }
        }
        .navigationTitle("实际成果")
        .toolbar {
            AsyncButton {
                try await store.act("/goals/\(goal.id)/results", body:["baseline":baseline,"targetResult":target,"value":value])
                dismiss()
            } label: { Text("保存") }
        }
    }
}

private struct PreviewTaskEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var task: GoalTask
    let deadline: String
    let save: (GoalTask) -> Void
    var body: some View {
        let first = Calendar.current.startOfDay(for: Date())
        NavigationStack {
            Form {
                TextField("行动内容", text: $task.title, axis: .vertical)
                DatePicker("日期", selection: Binding(get: { DateUtil.parse(task.due) },
                    set: { task.due = DateUtil.string($0) }),
                    in: first...max(first, DateUtil.parse(deadline)), displayedComponents: .date)
                Stepper("预计 \(task.estimateHours.formatted()) 小时", value: $task.estimateHours, in: 0.25...8, step: 0.25)
            }
            .navigationTitle("编辑预览任务")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { save(task); dismiss() }
                        .disabled(task.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
