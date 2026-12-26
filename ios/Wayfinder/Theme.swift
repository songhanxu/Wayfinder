import SwiftUI

extension Color {
    /// 微信绿
    static let wechat = Color(red: 7 / 255, green: 193 / 255, blue: 96 / 255)
    static let wechatInk = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 7 / 255, green: 193 / 255, blue: 96 / 255, alpha: 1) : UIColor(red: 6 / 255, green: 160 / 255, blue: 90 / 255, alpha: 1) })
    static let wechatLink = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 125 / 255, green: 144 / 255, blue: 169 / 255, alpha: 1) : UIColor(red: 87 / 255, green: 107 / 255, blue: 149 / 255, alpha: 1) })
    static let alertRed = Color(red: 250 / 255, green: 81 / 255, blue: 81 / 255)
    static let amber = Color(red: 217 / 255, green: 124 / 255, blue: 0)
    static let bubbleGreen = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 62 / 255, green: 181 / 255, blue: 117 / 255, alpha: 1) : UIColor(red: 149 / 255, green: 236 / 255, blue: 105 / 255, alpha: 1) })

    /// 聊天页背景、卡片/对方气泡背景、底部输入栏背景（适配深色模式）
    static let chatBg = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 17 / 255, green: 17 / 255, blue: 17 / 255, alpha: 1) : UIColor(red: 237 / 255, green: 237 / 255, blue: 237 / 255, alpha: 1) })
    static let chatCard = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 44 / 255, green: 44 / 255, blue: 46 / 255, alpha: 1) : .white })
    static let composerBg = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 30 / 255, green: 30 / 255, blue: 30 / 255, alpha: 1) : UIColor(red: 247 / 255, green: 247 / 255, blue: 247 / 255, alpha: 1) })

    /// 图表分类色（与 web 端一致，已通过色弱与对比度校验）
    static let series: [Color] = [
        Color(red: 6 / 255, green: 160 / 255, blue: 90 / 255),
        Color(red: 42 / 255, green: 111 / 255, blue: 240 / 255),
        Color(red: 217 / 255, green: 124 / 255, blue: 0),
        Color(red: 191 / 255, green: 58 / 255, blue: 143 / 255),
    ]
}

enum Labels {
    static var mood: [String] {
        AppLanguage.currentIsEnglish
            ? ["", "Very low", "A bit low", "Calm", "Good", "Great"]
            : ["", "很低落", "有点低落", "平静", "不错", "很好"]
    }
    static let moodColor: [Color] = [.gray, .alertRed, .amber, .gray, .series[1], .wechat]
    static var cause: [String: String] {
        AppLanguage.currentIsEnglish
            ? ["too_hard": "Too hard", "no_time": "Not enough time", "goal_changed": "Goal shifted", "other": "Multiple factors"]
            : ["too_hard": "任务太难", "no_time": "时间不足", "goal_changed": "目标可能变了", "other": "原因不单一"]
    }
    static var horizon: [String: String] {
        AppLanguage.currentIsEnglish
            ? ["short": "Short-term", "mid": "Mid-term", "long": "Long-term"]
            : ["short": "短期", "mid": "中期", "long": "长期"]
    }
    static var memory: [String: String] {
        AppLanguage.currentIsEnglish
            ? ["fact": "Fact", "preference": "Preference", "pattern": "Pattern", "concern": "Concern"]
            : ["fact": "事实", "preference": "偏好", "pattern": "规律", "concern": "困扰"]
    }
}

enum DateUtil {
    private static let cal = Calendar(identifier: .gregorian)
    private static let fmt: DateFormatter = {
        let f = DateFormatter()
        f.calendar = cal
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func parse(_ s: String) -> Date { fmt.date(from: String(s.prefix(10))) ?? Date() }
    static func string(_ d: Date) -> String { fmt.string(from: d) }
    static func today() -> String { string(Date()) }
    static func add(_ s: String, days: Int) -> String { string(cal.date(byAdding: .day, value: days, to: parse(s))!) }
    static func addMonths(_ s: String, _ n: Int) -> String { string(cal.date(byAdding: .month, value: n, to: parse(s))!) }
    static func diff(_ a: String, _ b: String) -> Int { cal.dateComponents([.day], from: parse(b), to: parse(a)).day ?? 0 }
    static func weekStart(_ s: String) -> String {
        let wd = (cal.component(.weekday, from: parse(s)) + 5) % 7
        return add(s, days: -wd)
    }

    static func label(_ s: String) -> String {
        let d = parse(s)
        let m = cal.component(.month, from: d)
        let day = cal.component(.day, from: d)
        if AppLanguage.currentIsEnglish {
            let months = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
            return "\(months[max(1, min(12, m))]) \(day)"
        }
        return "\(m)月\(day)日"
    }

    static func weekday(_ s: String) -> String {
        let idx = cal.component(.weekday, from: parse(s)) - 1
        let names = AppLanguage.currentIsEnglish
            ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
            : ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
        return names[max(0, min(6, idx))]
    }

    static func relative(_ s: String, to base: String) -> String {
        let n = diff(s, base)
        switch n {
        case 0: return L("今天", "Today")
        case -1: return L("昨天", "Yesterday")
        case 1: return L("明天", "Tomorrow")
        case -6 ... -2: return AppLanguage.currentIsEnglish ? "\(-n)d ago" : "\(-n) 天前"
        case 2 ... 6: return AppLanguage.currentIsEnglish ? "In \(n)d" : "\(n) 天后"
        default: return label(s)
        }
    }
}

// MARK: - 通用组件

/// 执行异步操作的按钮：自动显示加载状态与错误
struct AsyncButton<Label: View>: View {
    var role: ButtonRole?
    var action: () async throws -> Void
    @ViewBuilder var label: () -> Label
    @State private var busy = false
    @State private var error: String?

    init(role: ButtonRole? = nil, action: @escaping () async throws -> Void, @ViewBuilder label: @escaping () -> Label) {
        self.role = role
        self.action = action
        self.label = label
    }

    var body: some View {
        Button(role: role) {
            guard !busy else { return }
            busy = true
            Task {
                do { try await action() } catch { self.error = error.localizedDescription }
                busy = false
            }
        } label: {
            HStack(spacing: 6) {
                if busy { ProgressView().controlSize(.small) }
                label()
            }
        }
        .disabled(busy)
        .alert("出错了", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("好", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }
}

struct Bullets: View {
    var items: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(items, id: \.self) { s in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(.secondary).frame(width: 4, height: 4).offset(y: -3)
                    ReviewMarkdown.inline(s).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}

struct ProgressBar: View {
    var value: Double
    var marker: Double?
    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color(.systemGray5))
                Capsule().fill(Color.wechat).frame(width: geo.size.width * min(1, value))
                if let marker {
                    RoundedRectangle(cornerRadius: 1).fill(.secondary)
                        .frame(width: 2, height: 12)
                        .offset(x: geo.size.width * min(1, marker) - 1)
                }
            }
        }
        .frame(height: 4)
        .accessibilityLabel("已完成 \(Int(value * 100))%")
    }
}

struct ScoreRing: View {
    var score: Double
    var color: Color { score >= 70 ? .wechat : score >= 50 ? .amber : .alertRed }
    var body: some View {
        ZStack {
            Circle().stroke(Color(.systemGray5), lineWidth: 6)
            Circle().trim(from: 0, to: score / 100).stroke(color, style: StrokeStyle(lineWidth: 6, lineCap: .round)).rotationEffect(.degrees(-90))
            Text("\(Int(score))").font(.title3.bold())
        }
        .frame(width: 60, height: 60)
    }
}

struct CheckCircle: View {
    var status: TaskStatus
    var body: some View {
        Image(systemName: status == .done ? "checkmark.circle.fill" : status == .skipped ? "minus.circle" : "circle")
            .font(.title2)
            .foregroundStyle(status == .done ? Color.wechat : Color(.systemGray3))
    }
}

struct Tag: View {
    var text: String
    var color: Color = .secondary
    var body: some View {
        Text(text)
            .font(.caption)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .foregroundStyle(color)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
    }
}
