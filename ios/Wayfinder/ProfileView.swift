import SwiftUI

struct ProfileView: View {
    @EnvironmentObject var store: Store
    @State private var loggingIn = false
    @State private var legal: LegalView.Page?
    @State private var showRecords = false
    #if DEBUG
    @State private var versionTaps = 0
    @State private var showDeveloper = false
    #endif

    private var appVersion: String {
        let short = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        return "路书 \(short)"
    }

    var body: some View {
        NavigationStack {
            if let s = store.state {
                let p = s.profile
                let usableMemory = s.memory.filter(\.aiUsable).count
                List {
                    Section {
                        NavigationLink {
                            ProfileDetailView(profile: p)
                        } label: {
                            HStack(spacing: 14) {
                                Text(String((p.name.isEmpty ? "我" : p.name).prefix(1)))
                                    .font(.title2.bold()).foregroundStyle(.white)
                                    .frame(width: 56, height: 56)
                                    .background(Color.wechat, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack(spacing: 6) {
                                        Text(p.name.isEmpty ? "我的画像" : p.name)
                                            .font(.title3.bold())
                                        if store.account?.role == "admin" {
                                            Text("管理员")
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(Color.wechatInk)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 2)
                                                .background(Color.wechat.opacity(0.14), in: Capsule())
                                        }
                                    }
                                    Text(profileSubtitle(p))
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }

                    if store.demo {
                        Section {
                            AsyncButton { try await store.act("/demo/exit") } label: {
                                settingsRow("arrow.uturn.backward", .wechat, "退出示例，回到我的数据", subtitle: "当前正在浏览示例数据")
                            }
                            AsyncButton { try await store.act("/demo") } label: {
                                settingsRow("arrow.clockwise", .amber, "重置示例数据")
                            }
                        }
                    }

                    if !store.loggedIn {
                        Section {
                            Button { loggingIn = true } label: {
                                HStack(spacing: 12) {
                                    iconBadge("iphone", .wechat)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("登录账号").foregroundStyle(.primary)
                                        Text("登录后数据跟着账号走，换手机也不会丢").font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    chevron
                                }
                            }
                        }
                    }

                    Section {
                        NavigationLink { JournalView() } label: {
                            settingsRow("book.fill", .wechat, "记录", subtitle: "复盘时间线与生活影响因素")
                        }
                        NavigationLink { ExploreView() } label: {
                            settingsRow("binoculars.fill", .wechatLink, "探索", subtitle: "人生模拟器、情境对话训练")
                        }
                        NavigationLink { AISettingsView() } label: {
                            HStack(spacing: 12) {
                                iconBadge("sparkles", Color.series[1])
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("AI 与记忆").foregroundStyle(.primary)
                                    Text("云端分析、隐私授权与长期记忆").font(.footnote).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(aiSummary(usableMemory: usableMemory))
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    Section {
                        Button { showRecords = true } label: {
                            actionRow("globe", .teal, "在网页上查看我的记录")
                        }
                        if !store.demo {
                            AsyncButton { try await store.act("/demo") } label: {
                                actionRow("eyes", .indigo, "查看示例数据")
                            }
                        }
                        Button { legal = .privacy } label: {
                            actionRow("hand.raised.fill", .gray, "隐私政策")
                        }
                        Button { legal = .terms } label: {
                            actionRow("doc.text.fill", .gray, "用户协议")
                        }
                    } header: {
                        Text("关于与帮助")
                    }

                    Section {
                        NavigationLink { AccountSecurityView() } label: {
                            HStack(spacing: 12) {
                                iconBadge("person.badge.shield.checkmark.fill", .amber)
                                Text("账号与安全").foregroundStyle(.primary)
                                Spacer()
                                if let label = accountSummary {
                                    Text(label).font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    Section {
                        EmptyView()
                    } footer: {
                        VStack(spacing: 4) {
                            Text(appVersion)
                                .font(.footnote)
                                .foregroundStyle(.tertiary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                                .contentShape(Rectangle())
                                #if DEBUG
                                .onTapGesture {
                                    versionTaps += 1
                                    if versionTaps >= 5 {
                                        versionTaps = 0
                                        showDeveloper = true
                                    }
                                }
                                #endif
                        }
                    }
                }
                .listStyle(.insetGrouped)
                .navigationTitle("我的")
                .sheet(isPresented: $loggingIn) { PhoneLoginView() }
                .sheet(item: $legal) { LegalView(page: $0) }
                .sheet(isPresented: $showRecords) { RecordsWebView() }
                #if DEBUG
                .sheet(isPresented: $showDeveloper) { DeveloperSettingsSheet() }
                // 调试用：启动参数 -login YES 直接打开登录页，方便截图
                .onAppear { if UserDefaults.standard.bool(forKey: "login") && !store.loggedIn { loggingIn = true } }
                #endif
            }
        }
    }

    private func profileSubtitle(_ p: Profile) -> String {
        var parts: [String] = []
        if !p.occupation.isEmpty { parts.append(p.occupation) }
        parts.append("每周 \(p.weeklyHours.formatted()) 小时")
        if p.age > 0 { parts.append("\(Int(p.age)) 岁") }
        return parts.joined(separator: " · ")
    }

    private func aiSummary(usableMemory: Int) -> String {
        if store.account?.aiConsent == true {
            return usableMemory > 0 ? "\(usableMemory) 条记忆" : "已开启"
        }
        return "规则分析"
    }

    private var accountSummary: String? {
        guard store.loggedIn else { return "未登录" }
        if let phone = store.account?.phone { return phone }
        if let id = store.account?.identities.first?.identifier { return id }
        return "已登录"
    }

    private func iconBadge(_ systemName: String, _ color: Color) -> some View {
        Image(systemName: systemName)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 30, height: 30)
            .background(color, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }

    private var chevron: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tertiary)
    }

    private func settingsRow(_ icon: String, _ color: Color, _ title: String, subtitle: String? = nil) -> some View {
        HStack(spacing: 12) {
            iconBadge(icon, color)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(.primary)
                if let subtitle {
                    Text(subtitle).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func actionRow(_ icon: String, _ color: Color, _ title: String) -> some View {
        HStack(spacing: 12) {
            iconBadge(icon, color)
            Text(title).foregroundStyle(.primary)
            Spacer()
            chevron
        }
    }
}

private struct ProfileDetailView: View {
    @EnvironmentObject var store: Store
    var profile: Profile
    @State private var editing = false

    private var p: Profile { store.state?.profile ?? profile }

    var body: some View {
        List {
            Section {
                HStack(spacing: 14) {
                    Text(String((p.name.isEmpty ? "我" : p.name).prefix(1)))
                        .font(.title2.bold()).foregroundStyle(.white)
                        .frame(width: 60, height: 60)
                        .background(Color.wechat, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    VStack(alignment: .leading, spacing: 3) {
                        Text(p.name.isEmpty ? "我的画像" : p.name).font(.title3.bold())
                        Text([p.occupation, p.age > 0 ? "\(Int(p.age)) 岁" : "", p.yearsExp > 0 ? "工作 \(Int(p.yearsExp)) 年" : ""].filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 4)
            } footer: {
                Text("我对你的了解都在这里。你可以决定哪些信息允许 AI 使用，也可以随时修改或删除。")
            }

            Section("基本情况") {
                LabeledContent("每周可投入", value: "\(p.weeklyHours.formatted()) 小时")
                LabeledContent("学历", value: p.education.isEmpty ? "未填写" : p.education)
                LabeledContent("年收入", value: p.annualIncome.map { "\($0.formatted()) 万" } ?? "未填写")
                LabeledContent("资产", value: p.assets.map { "\($0.formatted()) 万" } ?? "未填写")
                if !p.skills.isEmpty { LabeledContent("技能", value: p.skills.joined(separator: "、")) }
                if !p.priorities.isEmpty { LabeledContent("看重", value: p.priorities.joined(separator: "、")) }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("个人资料")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("编辑") { editing = true }
            }
        }
        .sheet(isPresented: $editing) { EditProfileSheet(profile: p) }
    }
}

private struct AISettingsView: View {
    @EnvironmentObject var store: Store
    @State private var newMemory = ""
    @State private var cloudError: String?

    var body: some View {
        if let s = store.state {
            let p = s.profile
            List {
                Section {
                    if let info = store.account, info.aiAvailable == true {
                        Toggle("允许使用云端 AI", isOn: Binding(get: { info.aiConsent == true }, set: { enabled in
                            Task {
                                do { try await store.setCloudAI(enabled); cloudError = nil }
                                catch { cloudError = error.localizedDescription }
                            }
                        }))
                        if let cloudError { Text(cloudError).font(.footnote).foregroundStyle(.red) }
                        if info.aiConsent == true {
                            LabeledContent("今日剩余调用", value: (info.aiUnlimited == true || info.role == "admin") ? "不限次" : "\(info.aiRemaining ?? 0) 次")
                        }
                    }
                    LabeledContent("当前分析方式", value: store.llm.enabled ? "云端智能分析" : "本地规则分析")
                } header: {
                    Text("云端分析")
                } footer: {
                    if let info = store.account, info.aiAvailable == true {
                        Text("开启后，将按需向 \(info.aiProvider ?? "模型服务商") 发送对话、画像、目标、习惯及已授权的记忆、复盘和财务信息。可随时关闭，改用本地规则分析。")
                    }
                }

                Section("AI 可以使用哪些信息") {
                    perm("读取生活记录", "用于发现规律、诊断计划落后的原因", \.useJournal, p.permissions)
                    perm("使用财务数据", "用于人生模拟和目标可行性分析", \.useFinance, p.permissions)
                    perm("主动提醒", "发现进度落后或异常规律时主动告诉你", \.proactive, p.permissions)
                }

                Section {
                    ForEach(s.memory) { m in
                        Toggle(isOn: Binding(get: { m.aiUsable }, set: { v in Task { try? await store.act("/memory/\(m.id)", method: "PATCH", body: ["aiUsable": v]) } })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(m.content).foregroundStyle(m.aiUsable ? .primary : .secondary)
                                Text("\(Labels.memory[m.category] ?? "") · \(m.source == "user" ? "你填写的" : m.source == "journal" ? "来自日记" : "路书发现")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .swipeActions {
                            AsyncButton(role: .destructive) { try await store.act("/memory/\(m.id)", method: "DELETE") } label: { Label("删除", systemImage: "trash") }
                        }
                    }
                    HStack {
                        TextField("告诉我一件事，例如：每周三晚上陪家人", text: $newMemory)
                        AsyncButton {
                            try await store.act("/memory", body: ["content": newMemory, "category": "fact"])
                            newMemory = ""
                        } label: { Text("记住") }
                            .disabled(newMemory.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                } header: {
                    Text("长期记忆（\(s.memory.filter(\.aiUsable).count)/\(s.memory.count) 条允许 AI 使用）")
                } footer: {
                    Text("开关关闭后 AI 不会使用这条记忆；左滑删除。")
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("AI 与记忆")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func perm(_ title: String, _ desc: String, _ key: WritableKeyPath<Permissions, Bool>, _ current: Permissions) -> some View {
        Toggle(isOn: Binding(get: { current[keyPath: key] }, set: { v in
            var next = current
            next[keyPath: key] = v
            Task { try? await store.act("/profile", method: "PUT", body: ["permissions": next] as [String: Permissions]) }
        })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(desc).font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

private struct AccountSecurityView: View {
    @EnvironmentObject var store: Store
    @State private var loggingIn = false
    @State private var confirm: Confirm?

    enum Confirm: Identifiable { case reset, logout, deleteAccount; var id: Self { self } }

    var body: some View {
        List {
            Section("登录状态") {
                if store.loggedIn {
                    if let phone = store.account?.phone {
                        LabeledContent("手机号", value: phone)
                    } else if let identity = store.account?.identities.first {
                        LabeledContent("账号", value: identity.identifier)
                    } else {
                        LabeledContent("账号", value: "已登录")
                    }
                    if store.account?.role == "admin" {
                        LabeledContent("角色", value: "管理员")
                    }
                    Button("退出登录") { confirm = .logout }
                } else {
                    Button("登录或注册账号") { loggingIn = true }
                }
            }

            Section {
                Button("清空所有数据", role: .destructive) { confirm = .reset }
                if store.loggedIn {
                    Button("注销账号", role: .destructive) { confirm = .deleteAccount }
                }
            } header: {
                Text("数据管理")
            } footer: {
                Text("清空数据或注销账号后无法恢复，请谨慎操作。")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("账号与安全")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $loggingIn) { PhoneLoginView() }
        .confirmationDialog(confirmTitle, isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible, presenting: confirm) { c in
            switch c {
            case .reset:
                Button("清空", role: .destructive) { Task { _ = try? await store.act("/reset") } }
            case .logout:
                Button("退出登录", role: .destructive) { Task { await store.signOut() } }
            case .deleteAccount:
                Button("注销并删除全部数据", role: .destructive) { Task { try? await store.deleteAccount() } }
            }
        }
    }

    private var confirmTitle: String {
        switch confirm {
        case .logout: return "退出后这台设备会回到未登录状态，账号里的数据仍然保留，重新登录即可看到"
        case .deleteAccount: return "账号和它的全部数据（目标、复盘、记忆）都会被永久删除，无法恢复"
        default: return "目标、日记、记忆都会被删除，无法恢复"
        }
    }
}

#if DEBUG
private struct DeveloperSettingsSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var server = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("服务器地址", text: $server)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    AsyncButton {
                        if store.serverURL != server { store.setToken(nil); store.serverURL = server }
                        await store.boot()
                        dismiss()
                    } label: {
                        Text("保存并重新连接")
                    }
                } header: {
                    Text("后端服务器（仅 Debug）")
                } footer: {
                    Text("真机调试本地后端时，把地址改成电脑的局域网 IP，例如 http://192.168.1.10:8787。")
                }
                if let model = store.llm.model {
                    Section("调试信息") {
                        LabeledContent("模型", value: model)
                    }
                }
            }
            .navigationTitle("开发者选项")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
            }
            .onAppear { server = store.serverURL }
        }
    }
}
#endif

struct EditProfileSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State var profile: Profile
    @State private var skills = ""
    @State private var priorities = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("称呼", text: $profile.name)
                    TextField("职业", text: $profile.occupation)
                    TextField("学历", text: $profile.education)
                    field("年龄", $profile.age)
                    field("工作年限", $profile.yearsExp)
                    field("每周可投入（小时）", $profile.weeklyHours)
                }
                Section {
                    optionalField("年收入（万）", $profile.annualIncome)
                    optionalField("资产（万）", $profile.assets)
                    optionalField("每月开销（万）", $profile.monthlyExpense)
                    Picker("风险偏好", selection: $profile.riskPreference) {
                        Text("稳健").tag("low"); Text("平衡").tag("medium"); Text("进取").tag("high")
                    }
                } header: {
                    Text("财务（可不填）")
                } footer: {
                    Text("只用于人生模拟器。留空就不会提供给 AI。")
                }
                Section {
                    TextField("技能，用逗号分隔", text: $skills)
                    TextField("最看重什么，用逗号分隔", text: $priorities)
                }
            }
            .navigationTitle("编辑资料")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        var p = profile
                        p.skills = split(skills)
                        p.priorities = split(priorities)
                        try await store.act("/profile", method: "PUT", body: p)
                        dismiss()
                    } label: { Text("保存").bold() }
                }
            }
            .onAppear {
                skills = profile.skills.joined(separator: "，")
                priorities = profile.priorities.joined(separator: "，")
            }
        }
    }

    private func optionalField(_ label: String, _ v: Binding<Double?>) -> some View {
        LabeledContent(label) { TextField("未填写", value: v, format: .number).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
    }

    private func field(_ label: String, _ v: Binding<Double>) -> some View {
        LabeledContent(label) { TextField(label, value: v, format: .number).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
    }

    private func split(_ s: String) -> [String] {
        s.split(whereSeparator: { "，,、 ".contains($0) }).map(String.init)
    }
}
