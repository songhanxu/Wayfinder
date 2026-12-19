import Charts
import SwiftUI

/// “我的 → 探索”里的实验工具，由“我的”页的 NavigationStack 推入
struct ExploreView: View {
    var body: some View {
            List {
                Section {
                    NavigationLink { SimulatorView(kind: .career) } label: { tool("briefcase.fill", "稳定岗位还是新业务", "比较不同职业路径 5 年的收入、净资产、工作强度与风险") }
                    NavigationLink { SimulatorView(kind: .study) } label: { tool("graduationcap.fill", "读研还是工作", "把学费和少工作的几年算进去，比较长期回报") }
                    NavigationLink { SimulatorView(kind: .housing) } label: { tool("house.fill", "买房还是租房", "结合房价、利率、租金和投资收益，看看 10 年后的差别") }
                } header: { Text("人生模拟器") } footer: { Text("结果是不同假设下的可能范围，不是预言。") }
                Section {
                    NavigationLink { CoachListView() } label: { tool("bubble.left.and.bubble.right.fill", "情境对话训练", "我来扮演领导、同事或合作方，你来回应。每次练习都会打分。", color: .wechatLink) }
                } header: { Text("成长教练") }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("探索")
    }

    private func tool(_ icon: String, _ title: String, _ desc: String, color: Color = .wechat) -> some View {
        HStack(spacing: 14) {
            Image(systemName: icon).foregroundStyle(.white).frame(width: 36, height: 36).background(color, in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(desc).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}

// MARK: - 人生模拟器

enum SimKind { case career, study, housing }

struct SimulatorView: View {
    @EnvironmentObject var store: Store
    var kind: SimKind
    @State private var career = CareerSimInput(years: 5, assets: 30, monthlyExpense: 1, investReturn: 4, options: [])
    @State private var housing = HousingSimInput(assets: 150)
    @State private var result: SimResult?
    @State private var ready = false

    var title: String { kind == .career ? "稳定岗位还是新业务" : kind == .study ? "读研还是工作" : "买房还是租房" }

    var body: some View {
        Form {
            if kind == .housing { housingForm } else { careerForm }
            Section {
                AsyncButton {
                    result = kind == .housing
                        ? try await store.call("/simulate", body: housing, as: SimResult.self)
                        : try await store.call("/simulate", body: career, as: SimResult.self)
                } label: { Label(result == nil ? "开始模拟" : "用新的假设重新模拟", systemImage: "chart.line.uptrend.xyaxis").frame(maxWidth: .infinity) }
            }
            if let result { resultSections(result) }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear(perform: preset)
    }

    private func preset() {
        guard !ready, let p = store.state?.profile else { return }
        ready = true
        let fin = p.permissions.useFinance
        // 只在用户填写过且允许使用财务数据时带入，否则用示例数字
        func f(_ v: Double?, _ d: Double) -> Double { fin ? (v ?? d) : d }
        let income = f(p.annualIncome, 40)
        if kind == .study {
            career = CareerSimInput(years: 10, assets: f(p.assets, 30), monthlyExpense: f(p.monthlyExpense, 1), investReturn: 4, options: [
                CareerOption(name: "直接工作", salary: max(15, income * 0.5), growth: 7, volatility: 4, hoursPerWeek: 50, riskPerYear: 4, delayYears: 0, upfrontCost: 0, growthScore: 3),
                CareerOption(name: "读研后工作", salary: max(22, income * 0.7), growth: 9, volatility: 4, hoursPerWeek: 50, riskPerYear: 3, delayYears: 3, upfrontCost: 6, growthScore: 4),
            ])
        } else {
            career = CareerSimInput(years: 5, assets: f(p.assets, 30), monthlyExpense: f(p.monthlyExpense, 1), investReturn: 4, options: [
                CareerOption(name: "保持现在的岗位", salary: income, growth: 5, volatility: 3, hoursPerWeek: 45, riskPerYear: 3, delayYears: 0, upfrontCost: 0, growthScore: 3),
                CareerOption(name: "内部转岗做新业务", salary: (income * 1.15).rounded(), growth: 9, volatility: 6, hoursPerWeek: 52, riskPerYear: 5, delayYears: 0, upfrontCost: 0, growthScore: 4),
            ])
        }
        housing = HousingSimInput(assets: max(f(p.assets, 150), 150))
    }

    @ViewBuilder
    private var careerForm: some View {
        Section {
            num("模拟年数", $career.years)
            num("现有资产（万）", $career.assets)
            num("每月生活成本（万）", $career.monthlyExpense)
            num("投资年化收益 %", $career.investReturn)
        } header: { Text("共同假设") } footer: { Text("已用你画像里的资产与开销作为起点，每个数字都可以改成你自己的判断。") }
        ForEach($career.options) { $o in
            Section {
                TextField("选项名称", text: $o.name).font(.headline)
                num("起始年薪（万）", $o.salary)
                num("年均涨薪 %", $o.growth)
                num("每周工作小时", $o.hoursPerWeek)
                num("每年岗位变动概率 %", $o.riskPerYear)
                num("晚几年开始工作", $o.delayYears)
                num("一次性花费（万）", $o.upfrontCost)
                num("成长性 1-5", $o.growthScore)
            } header: {
                let i = career.options.firstIndex { $0.id == o.id } ?? 0
                HStack {
                    Circle().fill(Color.series[i % 4]).frame(width: 8, height: 8)
                    Text("选项 \(i + 1)")
                    Spacer()
                    if career.options.count > 1 {
                        Button("删除") { career.options.removeAll { $0.id == o.id } }.font(.footnote)
                    }
                }
            }
        }
        if career.options.count < 4, let last = career.options.last {
            Section {
                Button {
                    var n = last
                    n.id = UUID()
                    n.name = "方案 \(career.options.count + 1)"
                    career.options.append(n)
                } label: { Label("再加一个选项", systemImage: "plus") }
            }
        }
    }

    @ViewBuilder
    private var housingForm: some View {
        Section("房子") {
            num("房价（万）", $housing.price)
            num("首付比例 %", $housing.downPaymentPct)
            num("贷款利率 %", $housing.loanRate)
            num("贷款年限", $housing.loanYears)
            num("房价年涨幅 %", $housing.appreciation)
            num("房价波动 %", $housing.appreciationVol)
        }
        Section("租房") {
            num("同等房子月租（万）", $housing.rent)
            num("租金年涨幅 %", $housing.rentGrowth)
        }
        Section("你的情况") {
            num("现有资产（万）", $housing.assets)
            num("每月结余（万）", $housing.monthlyIncome)
            num("投资年化收益 %", $housing.investReturn)
            num("模拟年数", $housing.years)
        }
    }

    private func num(_ label: String, _ value: Binding<Double>) -> some View {
        LabeledContent(label) {
            TextField(label, value: value, format: .number).keyboardType(.decimalPad).multilineTextAlignment(.trailing).foregroundStyle(Color.wechatInk)
        }
    }

    @ViewBuilder
    private func resultSections(_ r: SimResult) -> some View {
        Section {
            FanChart(series: r.series).padding(.vertical, 6)
        } header: { Text("净资产的可能走势") } footer: { Text("实线为中位数，阴影为 10%–90% 区间。") }
        ForEach(Array(r.series.enumerated()), id: \.offset) { i, s in
            Section {
                ForEach(s.metrics, id: \.self) { m in LabeledContent(m.label, value: m.value) }
            } header: {
                HStack { Circle().fill(Color.series[i % 4]).frame(width: 8, height: 8); Text(s.name).textCase(nil) }
            }
        }
        if let dims = r.dimensions {
            Section("多维度对比") {
                ForEach(dims, id: \.self) { d in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(d.label).font(.footnote).foregroundStyle(.secondary)
                        ForEach(Array(d.values.enumerated()), id: \.offset) { i, v in
                            HStack {
                                Circle().fill(Color.series[i % 4]).frame(width: 6, height: 6)
                                ReviewMarkdown.inline(v.text).font(.subheadline)
                                Spacer()
                                HStack(spacing: 2) { ForEach(1 ... 5, id: \.self) { n in Capsule().fill(Double(n) <= v.score ? Color.wechat : Color(.systemGray5)).frame(width: 10, height: 4) } }
                                    .accessibilityLabel("\(Int(v.score)) / 5")
                            }
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        Section("怎么看这个结果") { Bullets(items: r.commentary).font(.subheadline) }
        Section("模型假设") { Bullets(items: r.assumptions).font(.footnote).foregroundStyle(.secondary) }
    }
}

struct FanChart: View {
    var series: [SimSeries]
    private struct Row: Identifiable { var id: String { "\(name)\(year)" }; var name: String; var year: Int; var p10: Double; var p50: Double; var p90: Double }

    var body: some View {
        let rows = series.flatMap { s in s.p50.indices.map { Row(name: s.name, year: $0, p10: s.p10[$0], p50: s.p50[$0], p90: s.p90[$0]) } }
        let scale = Dictionary(uniqueKeysWithValues: series.enumerated().map { ($1.name, Color.series[$0 % 4]) })
        Chart(rows) { r in
            AreaMark(x: .value("年", r.year), yStart: .value("P10", r.p10), yEnd: .value("P90", r.p90))
                .foregroundStyle(by: .value("方案", r.name)).opacity(0.15)
            LineMark(x: .value("年", r.year), y: .value("净资产（万）", r.p50))
                .foregroundStyle(by: .value("方案", r.name))
                .lineStyle(StrokeStyle(lineWidth: 2))
        }
        .chartForegroundStyleScale(domain: Array(scale.keys), range: series.map { scale[$0.name]! })
        .chartXAxis { AxisMarks { v in AxisValueLabel { Text((v.as(Int.self) ?? 0) == 0 ? "现在" : "\(v.as(Int.self) ?? 0)年") } } }
        .chartYAxis { AxisMarks { v in AxisGridLine(); AxisValueLabel { Text("\(Int(v.as(Double.self) ?? 0)) 万") } } }
        .chartLegend(position: .top, alignment: .leading)
        .frame(height: 220)
    }
}

// MARK: - 成长教练

struct Scenario: Identifiable {
    var id: String
    var skill: String
    var title: String
    var role: String
    var brief: String
    var opening: String
}

/// 与 web 端 src/lib/scenarios.ts 保持一致
let scenarios: [Scenario] = [
    Scenario(id: "delay-report", skill: "沟通表达", title: "向领导解释项目延期", role: "你的直属领导，务实、时间紧，关心影响和解决方案", brief: "你负责的项目原定周五上线，但因为接口联调问题需要延期一周。现在去向领导汇报。", opening: "你找我？我十分钟后还有个会，长话短说。"),
    Scenario(id: "push-proposal", skill: "影响力", title: "在跨部门会议上推动方案", role: "另一个部门的负责人，资源紧张，对新方案有顾虑", brief: "你提出了一个需要对方部门配合两周的改进方案，现在在会上争取他的支持。", opening: "这个方案我看了，但我们组这个月排期很满，为什么要现在做？"),
    Scenario(id: "raise", skill: "谈判", title: "年度绩效沟通时争取加薪", role: "你的直属领导，认可你的工作，但部门调薪预算有限", brief: "今年你主导的项目带来了明显增长，绩效沟通时你想争取一次合理的加薪。", opening: "今年整体表现不错。调薪的话，部门预算比较紧，你自己怎么看？"),
    Scenario(id: "conflict", skill: "人际沟通", title: "化解与同事的分歧", role: "和你在会上意见不合的同事，有点情绪", brief: "下午开会时你和同事在技术方案上发生了分歧，气氛有点僵。现在你主动去找他聊聊。", opening: "……有事吗？我在忙。"),
    Scenario(id: "say-no", skill: "边界感", title: "拒绝不合理的临时需求", role: "跨部门的产品经理，习惯临时插需求", brief: "周五下午，产品经理要求你今晚加一个新功能，但你本周排期已满，晚上还有学习计划。", opening: "哎，这个小功能今晚能加上吗？很简单的，老板明天要看。"),
]

struct CoachListView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        List {
            Section {
                ForEach(scenarios) { s in
                    let hist = store.state?.coach.filter { $0.scenarioId == s.id } ?? []
                    NavigationLink { PracticeView(scenario: s) } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Tag(text: s.skill, color: .wechatLink)
                                Spacer()
                                if let last = hist.first { Text("练过 \(hist.count) 次 · 最近 \(last.evaluation.overall.formatted()) 分").font(.caption).foregroundStyle(.secondary) }
                            }
                            Text(s.title).font(.headline)
                            ReviewMarkdown.inline(s.brief).font(.footnote).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 2)
                    }
                }
            } footer: { Text("结束后按条理、完整、具体、得体四个维度打分。同一场景多练几次，就能看到分数的变化。") }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("情境对话训练")
    }
}

struct PracticeView: View {
    @EnvironmentObject var store: Store
    var scenario: Scenario
    @State private var messages: [ChatMessage] = []
    @State private var input = ""
    @State private var thinking = false
    @State private var result: CoachSession?
    @State private var previous: CoachSession?
    @StateObject private var speech = SpeechRecognizer()

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("情境").font(.footnote).foregroundStyle(.secondary)
                        ReviewMarkdown(scenario.brief)
                        Text("对方：\(scenario.role)").font(.footnote).foregroundStyle(.secondary)
                    }
                    .padding().frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.chatCard, in: RoundedRectangle(cornerRadius: 10))

                    Bubble(message: ChatMessage(role: "assistant", content: scenario.opening))
                    ForEach(Array(messages.enumerated()), id: \.offset) { Bubble(message: $1) }
                    if thinking { Bubble(message: ChatMessage(role: "assistant", content: "…")).opacity(0.55) }

                    if let result { EvaluationCard(session: result, previous: previous) { messages = []; self.result = nil } }
                    else if messages.contains(where: { $0.role == "user" }) {
                        AsyncButton {
                            previous = store.state?.coach.first { $0.scenarioId == scenario.id }
                            result = try await store.act("/coach/evaluate", body: CoachPayload(scenarioId: scenario.id, messages: messages), as: CoachSession.self)
                        } label: { Text("结束练习并评分").frame(maxWidth: .infinity) }
                            .buttonStyle(.borderedProminent).controlSize(.large)
                    }
                    Color.clear.frame(maxWidth: .infinity).frame(height: 1).id("end")
                }
                .padding()
                .containerRelativeFrame(.horizontal)
            }
            .onChange(of: messages.count) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            .dismissKeyboardOnTap()
            .onChange(of: result?.id) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
        }
        .background(Color.chatBg)
        .safeAreaInset(edge: .bottom) {
            if result == nil {
                ChatComposer(placeholder: "你会怎么回应？", input: $input, busy: thinking, speech: speech) { send($0) }
            }
        }
        .navigationTitle(scenario.title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func send(_ text: String? = nil) {
        let c = (text ?? input).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !c.isEmpty, !thinking else { return }
        messages.append(ChatMessage(role: "user", content: c))
        if text == nil || text == input { input = "" }
        thinking = true
        Task {
            if let r = try? await store.call("/coach/reply", body: CoachPayload(scenarioId: scenario.id, messages: messages), as: [String: String].self) {
                messages.append(ChatMessage(role: "assistant", content: r["reply"] ?? ""))
            }
            thinking = false
        }
    }

    private struct CoachPayload: Encodable { var scenarioId: String; var messages: [ChatMessage] }
}

struct EvaluationCard: View {
    var session: CoachSession
    var previous: CoachSession?
    var onRestart: () -> Void

    var body: some View {
        let e = session.evaluation
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(e.overall.formatted()).font(.system(size: 40, weight: .bold, design: .rounded))
                Text("/ 10").foregroundStyle(.secondary)
                Spacer()
                if let p = previous {
                    let d = e.overall - p.evaluation.overall
                    Tag(text: "比上次 \(d >= 0 ? "+" : "")\(d.formatted(.number.precision(.fractionLength(1))))", color: d > 0 ? .wechatInk : d < 0 ? .alertRed : .secondary)
                }
            }
            ForEach([("条理", e.scores.structure, previous?.evaluation.scores.structure), ("完整", e.scores.completeness, previous?.evaluation.scores.completeness), ("具体", e.scores.specificity, previous?.evaluation.scores.specificity), ("得体", e.scores.empathy, previous?.evaluation.scores.empathy)], id: \.0) { name, v, before in
                HStack {
                    Text(name).font(.footnote).foregroundStyle(.secondary).frame(width: 34, alignment: .leading)
                    ProgressBar(value: v / 10, marker: before.map { $0 / 10 })
                    Text(v.formatted()).font(.footnote.monospacedDigit()).frame(width: 24, alignment: .trailing)
                }
            }
            if previous != nil { Text("竖线是上次的得分").font(.caption).foregroundStyle(.secondary) }
            Divider()
            Text("做得好的地方").font(.footnote).foregroundStyle(.secondary)
            Bullets(items: e.strengths).font(.subheadline)
            Text("下次可以改进").font(.footnote).foregroundStyle(.secondary)
            Bullets(items: e.improvements).font(.subheadline)
            if let b = e.betterVersion {
                Text("参考说法").font(.footnote).foregroundStyle(.secondary)
                ReviewMarkdown(b).font(.subheadline)
            }
            Button("再练一次", action: onRestart).buttonStyle(.bordered)
        }
        .padding()
        .background(Color.chatCard, in: RoundedRectangle(cornerRadius: 12))
    }
}
