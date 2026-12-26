import Foundation

// 与 web 端 src/lib/types.ts 一一对应。日期统一用 "YYYY-MM-DD" 字符串。

struct AppState: Codable {
    var profile: Profile
    var memory: [MemoryItem]
    var goals: [Goal]
    var journals: [JournalEntry]
    var habits: [Habit]
    var insights: [Insight]
    var coach: [CoachSession]
    var reports: [Report]
}

struct StateResponse: Codable {
    var state: AppState
    var llm: LLMInfo
    var today: String
    /// 正在查看示例数据（与用户自己的数据分开存放）
    var demo: Bool?
}

struct LLMInfo: Codable {
    var enabled: Bool
    var model: String?
}

struct Permissions: Codable, Equatable {
    var useJournal: Bool
    var useFinance: Bool
    var proactive: Bool
}

struct Profile: Codable {
    var availableDays: [Int]?
    var timeWindow: String?
    var awayUntil: String?
    var name: String
    var age: Double
    var occupation: String
    var education: String
    var yearsExp: Double
    var skills: [String]
    var weeklyHours: Double
    /// 财务信息由用户自愿填写，未填写为 nil
    var annualIncome: Double?
    var assets: Double?
    var monthlyExpense: Double?
    var riskPreference: String
    var priorities: [String]
    var permissions: Permissions

    enum CodingKeys: String, CodingKey {
        case availableDays, timeWindow, awayUntil
        case name, age, occupation, education, yearsExp, skills, weeklyHours, annualIncome, assets, monthlyExpense, riskPreference, priorities, permissions
    }

    /// 财务字段留空时显式发送 null，后端据此清除；默认的 Codable 会直接省略
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(availableDays, forKey: .availableDays)
        try c.encodeIfPresent(timeWindow, forKey: .timeWindow)
        try c.encodeIfPresent(awayUntil, forKey: .awayUntil)
        try c.encode(name, forKey: .name)
        try c.encode(age, forKey: .age)
        try c.encode(occupation, forKey: .occupation)
        try c.encode(education, forKey: .education)
        try c.encode(yearsExp, forKey: .yearsExp)
        try c.encode(skills, forKey: .skills)
        try c.encode(weeklyHours, forKey: .weeklyHours)
        try c.encode(annualIncome, forKey: .annualIncome)
        try c.encode(assets, forKey: .assets)
        try c.encode(monthlyExpense, forKey: .monthlyExpense)
        try c.encode(riskPreference, forKey: .riskPreference)
        try c.encode(priorities, forKey: .priorities)
        try c.encode(permissions, forKey: .permissions)
    }
}

struct MemoryItem: Codable, Identifiable {
    var id: String
    var category: String
    var content: String
    var source: String
    var createdAt: String
    var aiUsable: Bool
}

enum TaskStatus: String, Codable { case todo, done, skipped }

struct GoalTask: Codable, Identifiable, Hashable {
    var id: String
    var goalId: String
    var milestoneId: String
    var title: String
    var due: String
    var estimateHours: Double
    var status: TaskStatus
    var doneAt: String?
    var evidence: String?
    var rescheduled: Bool?
    /// 截止日固定时为缩小范围而删减的任务
    var dropped: Bool?
    /// 最近一次没做的原因（AI 从复盘里判断，用户可修改）
    var reason: String?
    var reasonNote: String?

    var isHistory: Bool { rescheduled == true }
}

struct Milestone: Codable, Identifiable {
    struct Template: Codable {
        var title: String
        var weekday: Int?
        var due: String?
        var estimateHours: Double
    }
    var weekly: [Template]?
    var oneOff: [Template]?
    var id: String
    var title: String
    var level: String
    var start: String
    var end: String
}

struct Feasibility: Codable {
    var score: Double
    var verdict: String
    var strengths: [String]
    var gaps: [String]
    var risks: [String]
}

struct Adjustment: Codable, Identifiable {
    struct Diagnosis: Codable {
        var cause: String
        var explanation: String
        var evidence: [String]
    }
    struct NewTask: Codable {
        var title: String
        var due: String
        var estimateHours: Double
    }
    struct Proposal: Codable {
        var summary: String
        var changes: [String]
        var weeklyHours: Double?
        var deadline: String?
        var removeTaskIds: [String]
        var addTasks: [NewTask]
        var shiftDays: Double?
    }
    var id: String
    var createdAt: String
    var trigger: String
    var diagnosis: Diagnosis
    var proposal: Proposal
    var status: String
}

struct Goal: Codable, Identifiable {
    struct Result: Codable { var date: String; var value: String }
    var baseline: String?
    var targetResult: String?
    var results: [Result]?
    var keywords: [String]?
    var generationSource: String?
    var id: String
    var title: String
    var why: String
    var horizon: String
    var deadline: String
    /// fixed：考试等不能改的日子；flexible：可以顺延
    var deadlineType: String?
    var createdAt: String
    var status: String
    var weeklyHours: Double
    var feasibility: Feasibility
    var milestones: [Milestone]
    var tasks: [GoalTask]
    var adjustments: [Adjustment]

    var activeTasks: [GoalTask] { tasks.filter { !$0.isHistory } }

    func progress(at today: String) -> (done: Int, total: Int, rate: Double, expected: Double) {
        let ts = activeTasks
        let done = ts.filter { $0.status == .done }.count
        let due = ts.filter { $0.due <= today }.count
        let total = ts.count
        return (done, total, total > 0 ? Double(done) / Double(total) : 0, total > 0 ? Double(due) / Double(total) : 0)
    }

    var pendingAdjustment: Adjustment? { adjustments.first { $0.status == "pending" } }
    var isFixed: Bool { deadlineType == "fixed" }
}

struct ChatMessage: Codable, Hashable {
    var role: String
    var content: String
}

struct TaskUpdate: Codable, Hashable {
    var taskId: String
    var goalId: String
    var status: TaskStatus
    var note: String
    var reason: String?
}

struct HabitUpdate: Codable, Hashable {
    var habitId: String
    var done: Bool
    var value: String?
    var note: String
}

/// 没做的原因
enum Reasons {
    static let all = ["no_time", "too_hard", "unwilling", "unexpected", "other"]
    static let text = ["no_time": "时间不够", "too_hard": "太难", "unwilling": "不想做", "unexpected": "意外情况", "other": "其他"]
}

struct Sleep: Codable, Hashable {
    var bedtime: String?
    var wake: String?
    var late: Bool
}

struct JournalEntry: Codable, Identifiable {
    var id: String
    var date: String
    var messages: [ChatMessage]
    var summary: String
    var events: [String]
    var mood: Int
    var moodLabel: String
    var stress: Int
    var stressSources: [String]
    var sleep: Sleep?
    var taskUpdates: [TaskUpdate]
    var habitUpdates: [HabitUpdate]?
    var memoryCandidates: [String]
    var tags: [String]
}

/// 提取出的日记草稿（尚未保存，没有 id）
struct JournalDraft: Codable {
    var date: String
    var messages: [ChatMessage]
    var summary: String
    var events: [String]
    var mood: Int
    var moodLabel: String
    var stress: Int
    var stressSources: [String]
    var sleep: Sleep?
    var taskUpdates: [TaskUpdate]
    var habitUpdates: [HabitUpdate]?
    var memoryCandidates: [String]
    var tags: [String]
}

struct HabitLog: Codable, Hashable {
    var date: String
    var done: Bool
    var value: String?
    var source: String?
}

struct Habit: Codable, Identifiable {
    var weekdays: [Int]?
    var goalId: String?
    struct Redesign: Codable {
        var at: String
        var analysis: [String]
        var plan: [String]
        var newTitle: String?
        var newTarget: String?
        var newCue: String?
        var appliedAt: String?
    }
    var id: String
    var title: String
    var cue: String
    var target: String
    var createdAt: String
    var logs: [HabitLog]
    var redesigns: [Redesign]
}

struct Insight: Codable, Identifiable {
    struct Action: Codable {
        var type: String
        var targetId: String?
        var label: String
    }
    var id: String
    var kind: String
    var severity: String
    var title: String
    var body: String
    var evidence: [String]
    var action: Action?
    var createdAt: String
    var updatedAt: String?
    var status: String
}

struct CoachScores: Codable {
    var structure: Double
    var completeness: Double
    var specificity: Double
    var empathy: Double
}

struct CoachSession: Codable, Identifiable {
    struct Evaluation: Codable {
        var scores: CoachScores
        var overall: Double
        var strengths: [String]
        var improvements: [String]
        var betterVersion: String?
    }
    var id: String
    var scenarioId: String
    var title: String
    var evaluation: Evaluation
    var createdAt: String
}

struct Report: Codable, Identifiable {
    var id: String
    var goalId: String
    var from: String
    var to: String
    /// 期间完成率：按原计划
    var completionRate: Double
    /// 整体进度：按当前计划，与 expectedRate 口径一致
    var overallRate: Double?
    var expectedRate: Double
    var adjustedCount: Int?
    var doneCount: Int
    var totalCount: Int
    var achievements: [String]
    var obstacles: [String]
    var gap: String
    var suggestions: [String]
    var quotes: [Quote]?

    struct Quote: Codable, Hashable { var date: String; var text: String }
}

// MARK: - 人生模拟器

struct CareerOption: Codable, Identifiable {
    var id = UUID()
    var name: String
    var salary: Double
    var growth: Double
    var volatility: Double
    var hoursPerWeek: Double
    var riskPerYear: Double
    var delayYears: Double
    var upfrontCost: Double
    var growthScore: Double

    enum CodingKeys: String, CodingKey { case name, salary, growth, volatility, hoursPerWeek, riskPerYear, delayYears, upfrontCost, growthScore }
}

struct CareerSimInput: Codable {
    var kind = "career"
    var years: Double
    var assets: Double
    var monthlyExpense: Double
    var investReturn: Double
    var options: [CareerOption]
}

struct HousingSimInput: Codable {
    var kind = "housing"
    var years: Double = 10
    var assets: Double
    var price: Double = 450
    var downPaymentPct: Double = 30
    var loanRate: Double = 3.1
    var loanYears: Double = 30
    var appreciation: Double = 1
    var appreciationVol: Double = 5
    var rent: Double = 0.6
    var rentGrowth: Double = 2
    var investReturn: Double = 4
    var monthlyIncome: Double = 2
}

struct SimSeries: Codable, Identifiable {
    struct Metric: Codable, Hashable { var label: String; var value: String }
    var name: String
    var p10: [Double]
    var p50: [Double]
    var p90: [Double]
    var metrics: [Metric]
    var id: String { name }
}

struct SimResult: Codable {
    struct Dimension: Codable, Hashable {
        struct Value: Codable, Hashable { var text: String; var score: Double }
        var label: String
        var values: [Value]
    }
    var series: [SimSeries]
    var dimensions: [Dimension]?
    var assumptions: [String]
    var commentary: [String]
}

// MARK: - 复盘联动

struct ReviewOpening: Codable {
    struct Item: Codable, Identifiable {
        var id: String
        var title: String
        var target: String
        var done: Bool?
    }
    var greeting: String
    var tasks: [OpeningTask]
    var habits: [Item]
    var messages: [ChatMessage]?
}

struct OpeningTask: Codable, Identifiable {
    var id: String
    var goalId: String
    var title: String
    var due: String
    var status: TaskStatus
    var goalTitle: String
}

struct ReviewWrapUp: Codable {
    struct Lighten: Codable { var keepTaskId: String; var moveTaskIds: [String] }
    var text: String
    var weekDone: Int
    var weekTotal: Int
    var lighten: Lighten?
}

struct GoalSuggestion: Codable, Hashable {
    var title: String
    var reason: String
    var weeks: Int
    var deadlineType: String
}

struct Pattern: Codable, Identifiable {
    struct Suggestion: Codable {
        var label: String
        var detail: String
        var kind: String
        var goalId: String?
        var habitId: String?
    }
    var id: String
    var title: String
    var body: String
    var evidence: [String]
    var suggestion: Suggestion?
}

struct Factor: Codable, Hashable {
    var label: String
    var detail: String
}

// MARK: - 账户

struct AccountInfo: Codable {
    struct Identity: Codable, Hashable { var provider: String; var identifier: String; var verified: Bool }
    var userId: String
    var loggedIn: Bool
    var role: String?
    var anonymous: Bool?
    var smsAvailable: Bool?
    var emailAvailable: Bool?
    var appleAvailable: Bool?
    var hasPassword: Bool?
    var passwordRegistration: Bool?
    var aiDecided: Bool?
    var aiAvailable: Bool?
    var aiConsent: Bool?
    var aiProvider: String?
    var aiRemaining: Int?
    var aiUnlimited: Bool?
    var canChat: Bool {
        aiAvailable == true && aiConsent == true && (aiUnlimited == true || aiRemaining != 0)
    }
    var privacyVersion: String?
    var privacyAccepted: Bool?
    var authRequired: Bool
    var smsDevMode: Bool?
    var emailDevMode: Bool?
    var identities: [Identity]

    var phone: String? { identities.first { $0.provider == "phone" }?.identifier }
    var email: String? { identities.first { $0.provider == "email" }?.identifier }
    var username: String? { identities.first { $0.provider == "password" }?.identifier }
    var appleBound: Bool { identities.contains { $0.provider == "apple" } }
}

struct SmsSendResult: Codable {
    var ok: Bool
    var cooldown: Int?
    /// 服务器没接短信服务时返回，方便开发调试
    var devCode: String?
}

struct LoginResult: Codable {
    var token: String
    var userId: String
    var created: Bool
    var claimed: Bool
}
