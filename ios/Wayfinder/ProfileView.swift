import SwiftUI
import UserNotifications

struct ProfileView: View {
    @EnvironmentObject var store: Store
    @State private var loggingIn = false
    @State private var legal: LegalView.Page?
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
                                        Text("登录或注册").foregroundStyle(.primary)
                                        Text("登录后数据跟着账号走，换手机也不会丢").font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    chevron
                                }
                            }
                        }
                    }

                    Section {
                        if !store.demo, let user = store.account?.userId {
                            NavigationLink { ReminderSettings(user: user) } label: {
                                settingsRow("bell.fill", .wechat, L("本机提醒", "Reminders"), subtitle: L("每日行动、复盘、截止日和周总结", "Daily actions, reviews, deadlines & weekly recap"))
                            }
                        }
                        NavigationLink { JournalView() } label: {
                            settingsRow("book.fill", .wechat, L("记录", "Journal"), subtitle: L("复盘时间线与生活影响因素", "Review timeline & life patterns"))
                        }
                        NavigationLink { ExploreView() } label: {
                            settingsRow("binoculars.fill", .wechatLink, L("探索", "Explore"), subtitle: L("人生模拟器、情境对话训练", "Life simulator & roleplay coach"))
                        }
                        NavigationLink { AISettingsView() } label: {
                            HStack(spacing: 12) {
                                iconBadge("sparkles", Color.series[1])
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(L("AI 与记忆", "AI & Memory")).foregroundStyle(.primary)
                                    Text(L("云端分析、隐私授权与长期记忆", "Cloud AI, privacy controls & memory")).font(.footnote).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(aiSummary(usableMemory: usableMemory))
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }

                    Section {
                        NavigationLink { LanguageSettingsView() } label: {
                            HStack(spacing: 12) {
                                iconBadge("globe", .blue)
                                Text(L("语言", "Language")).foregroundStyle(.primary)
                                Spacer()
                                Text(store.language.displayName).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                        if !store.demo {
                            AsyncButton { try await store.act("/demo") } label: {
                                actionRow("eyes", .indigo, L("查看示例数据", "Explore Demo Data"))
                            }
                        }
                        Button { legal = .privacy } label: {
                            actionRow("hand.raised.fill", .gray, L("隐私政策", "Privacy Policy"))
                        }
                        Button { legal = .terms } label: {
                            actionRow("doc.text.fill", .gray, L("用户协议", "Terms of Service"))
                        }
                    } header: {
                        Text(L("通用与关于", "General & About"))
                    }

                    Section {
                        NavigationLink { AccountSecurityView() } label: {
                            HStack(spacing: 12) {
                                iconBadge("person.badge.shield.checkmark.fill", .amber)
                                Text(L("账号与安全", "Account & Security")).foregroundStyle(.primary)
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
                .navigationTitle(L("我的", "Me"))
                .sheet(isPresented: $loggingIn) { PhoneLoginView() }
                .sheet(item: $legal) { LegalView(page: $0) }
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
                    LabeledContent("当前分析方式", value: store.llm.enabled ? "云端智能分析" : "规则分析")
                } header: {
                    Text("云端分析")
                } footer: {
                    if let info = store.account, info.aiAvailable == true {
                        Text("开启后，将按需向 \(info.aiProvider ?? "模型服务商") 发送对话、画像、目标、习惯及已授权的记忆、复盘和财务信息。可随时关闭，改用规则分析。")
                    }
                }

                Section("AI 可以使用哪些信息") {
                    perm("读取生活记录", "用于发现规律、诊断计划落后的原因", \.useJournal, p.permissions)
                    perm("使用财务数据", "用于人生模拟和目标可行性分析", \.useFinance, p.permissions)
                    perm("主动提醒", "每天最多 2 条，22:00 至次日 8:00 静默，忽略后 7 天内不再提醒同一问题", \.proactive, p.permissions)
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

private struct LanguageSettingsView: View {
    @EnvironmentObject var store: Store

    var body: some View {
        List {
            Section {
                ForEach(AppLanguage.allCases) { option in
                    Button {
                        guard store.language != option else { return }
                        store.language = option
                        Task { await store.refresh() }
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(option.displayName).foregroundStyle(.primary)
                                if option == .system {
                                    Text(L("根据系统地区与首选语言自动选择中文或英文", "Automatically matches your device language (Chinese or English)"))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            Spacer()
                            if store.language == option {
                                Image(systemName: "checkmark").foregroundStyle(Color.wechat)
                            }
                        }
                    }
                }
            } footer: {
                Text(L("切换语言会立即生效，AI 回复、语音识别和法律文档也会同步切换。", "Changes take effect immediately across the interface, AI replies, voice input, and legal documents."))
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(L("语言", "Language"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct AccountSecurityView: View {
    @EnvironmentObject var store: Store
    @State private var loggingIn = false
    @State private var changingPassword = false
    @State private var bindingKind: BindIdentitySheet.Kind?
    @State private var confirm: Confirm?
    @State private var actionError: String?
    @State private var actionNotice: String?
    @State private var exportURL: URL?

    enum Confirm: Identifiable { case reset, logout, deleteAccount; var id: Self { self } }

    private var hasPasswordIdentity: Bool {
        store.account?.hasPassword == true || store.account?.identities.contains(where: { $0.provider == "password" }) == true
    }

    var body: some View {
        List {
            if let actionError {
                Section {
                    Label(actionError, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .foregroundStyle(Color.alertRed)
                }
            }
            if let actionNotice {
                Section {
                    Label(actionNotice, systemImage: "checkmark.circle.fill")
                        .font(.footnote)
                        .foregroundStyle(Color.wechatInk)
                }
            }

            Section("登录状态") {
                if store.loggedIn {
                    if let email = store.account?.email {
                        LabeledContent(L("邮箱", "Email"), value: email)
                    } else if store.account?.emailAvailable != false {
                        Button(L("绑定邮箱", "Bind Email")) { bindingKind = .email }
                    }
                    if let phone = store.account?.phone {
                        LabeledContent(L("手机号", "Phone"), value: phone)
                    } else if store.account?.smsAvailable != false {
                        Button(L("绑定手机号", "Bind Phone")) { bindingKind = .phone }
                    }
                    if store.account?.appleBound == true {
                        LabeledContent("Apple ID", value: L("已关联", "Connected"))
                    }
                    if let username = store.account?.username {
                        LabeledContent(L("用户名", "Username"), value: username)
                    }
                    if store.account?.role == "admin" {
                        LabeledContent("角色", value: "管理员")
                    }
                    if hasPasswordIdentity {
                        if store.account?.role == "user" && store.account?.username != nil {
                            NavigationLink("生成一次性恢复码") { RecoveryView(issuing: true) }
                        }
                        Button("修改密码") { changingPassword = true }
                    }
                    Button("退出登录") { confirm = .logout }
                } else {
                    Button("登录或注册账号") { loggingIn = true }
                }
            }

            Section {
                AsyncButton {
                    actionError = nil
                    let data = try await store.api.request("/export", as: Data.self)
                    _ = try JSONSerialization.jsonObject(with: data)
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent("wayfinder-export-\(store.today).json")
                    try data.write(to: url, options: [.atomic, .completeFileProtection])
                    exportURL = url
                } label: {
                    Label("导出我的全部数据（JSON）", systemImage: "square.and.arrow.up")
                }
                if let url = exportURL {
                    ShareLink(item: url) {
                        Label("分享已生成的导出文件", systemImage: "doc.badge.arrow.up")
                            .foregroundStyle(Color.wechatInk)
                    }
                }
            } header: {
                Text("数据导出")
            } footer: {
                Text("导出内容包含你的个人资料、目标与计划、习惯、复盘记录和长期记忆。")
            }

            Section {
                if store.demo {
                    AsyncButton {
                        actionError = nil
                        try await store.act("/demo/exit")
                        actionNotice = "已退出示例模式，回到你的个人数据。"
                    } label: {
                        Text("退出示例模式")
                    }
                } else {
                    Button("清空所有数据", role: .destructive) { confirm = .reset }
                }
                if store.loggedIn {
                    Button("注销账号", role: .destructive) { confirm = .deleteAccount }
                }
            } header: {
                Text("数据管理")
            } footer: {
                Text(store.demo ? "当前正在浏览示例数据，清空功能已停用，不会影响你的真实个人数据。" : "清空数据或注销账号后无法恢复，请谨慎操作。")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("账号与安全")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $loggingIn) { PhoneLoginView() }
        .sheet(item: $bindingKind) { kind in
            BindIdentitySheet(kind: kind) {
                actionNotice = kind == .email ? L("邮箱绑定成功。", "Email bound successfully.") : L("手机号绑定成功。", "Phone number bound successfully.")
                actionError = nil
            }
        }
        .sheet(isPresented: $changingPassword) {
            ChangePasswordSheet {
                actionNotice = "密码已更新，其他设备需重新登录。"
                actionError = nil
            }
        }
        .confirmationDialog(confirmTitle, isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible, presenting: confirm) { c in
            switch c {
            case .reset:
                Button("清空", role: .destructive) {
                    Task {
                        do {
                            try await store.act("/reset")
                            actionError = nil
                            actionNotice = "已清空所有个人数据。"
                        } catch {
                            actionError = "清空失败：\(error.localizedDescription)"
                        }
                    }
                }
            case .logout:
                Button("退出登录", role: .destructive) { Task { await store.signOut() } }
            case .deleteAccount:
                Button("注销并删除全部数据", role: .destructive) {
                    Task {
                        do {
                            try await store.deleteAccount()
                        } catch {
                            actionError = "注销失败：\(error.localizedDescription)"
                        }
                    }
                }
            }
        }
    }

    private var confirmTitle: String {
        switch confirm {
        case .logout: return "退出后这台设备会回到未登录状态，账号里的数据仍然保留，重新登录即可看到"
        case .deleteAccount: return "账号和它的全部数据（目标、复盘、记忆）都会被永久删除，无法恢复"
        default: return "你的目标、复盘、未归档聊天和记忆都会被永久删除，无法恢复"
        }
    }
}

private struct ChangePasswordSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var onSuccess: () -> Void
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""
    @State private var error: String?

    private struct ChangeResult: Codable { var ok: Bool; var token: String; var expiresAt: String }

    private var canSubmit: Bool {
        !currentPassword.isEmpty && newPassword.trimmingCharacters(in: .whitespaces).count >= 8 && newPassword == confirmPassword
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("当前密码", text: $currentPassword)
                    SecureField("新密码（8–128 位）", text: $newPassword)
                    SecureField("再次输入新密码", text: $confirmPassword)
                } footer: {
                    Text("修改成功后，当前设备保持登录，其他设备将自动退出。")
                }
                if !confirmPassword.isEmpty && newPassword != confirmPassword {
                    Section {
                        Text("两次输入的新密码不一致").font(.footnote).foregroundStyle(Color.alertRed)
                    }
                }
                if let error {
                    Section {
                        Text(error).font(.footnote).foregroundStyle(Color.alertRed)
                    }
                }
            }
            .navigationTitle("修改密码")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        error = nil
                        do {
                            let res = try await store.api.request("/auth/password/change", method: "POST", body: [
                                "currentPassword": currentPassword,
                                "newPassword": newPassword,
                            ], as: ChangeResult.self)
                            store.setToken(res.token)
                            onSuccess()
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    } label: { Text("保存").bold() }
                        .disabled(!canSubmit)
                }
            }
        }
    }
}

private struct BindIdentitySheet: View {
    enum Kind: String, Identifiable {
        case email, phone
        var id: String { rawValue }
    }
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let kind: Kind
    var onSuccess: () -> Void

    @State private var target = ""
    @State private var code = ""
    @State private var password = ""
    @State private var cooldown = 0
    @State private var busy = false
    @State private var error: String?
    @State private var notice: String?

    private var needsPassword: Bool { store.account?.hasPassword != true }
    private var validTarget: Bool {
        let s = target.trimmingCharacters(in: .whitespacesAndNewlines)
        if kind == .phone { return s.filter(\.isNumber).count == 11 && s.hasPrefix("1") }
        return s.contains("@") && s.contains(".") && !s.contains(" ")
    }
    private var canSubmit: Bool {
        validTarget && code.count == 6 && (password.isEmpty || password.trimmingCharacters(in: .whitespaces).count >= 8)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if kind == .phone {
                        HStack {
                            Text("+86").foregroundStyle(.secondary)
                            TextField(L("11 位中国大陆手机号", "11-digit phone number"), text: $target)
                                .keyboardType(.numberPad)
                                .onChange(of: target) { _, v in target = String(v.filter(\.isNumber).prefix(11)) }
                        }
                    } else {
                        TextField(L("邮箱地址", "Email address"), text: $target)
                            .keyboardType(.emailAddress).textContentType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                    HStack {
                        TextField(L("6 位验证码", "6-digit code"), text: $code)
                            .keyboardType(.numberPad)
                            .onChange(of: code) { _, v in code = String(v.filter(\.isNumber).prefix(6)) }
                        Button(cooldown > 0 ? L("\(cooldown) 秒后重发", "Resend (\(cooldown)s)") : L("获取验证码", "Send Code")) {
                            Task { await sendCode() }
                        }
                        .buttonStyle(.borderless)
                        .disabled(!validTarget || cooldown > 0 || busy)
                    }
                    if needsPassword {
                        SecureField(L("顺便设置密码（可选，8–128 位）", "Set password (optional, 8–128 chars)"), text: $password)
                            .textContentType(.newPassword)
                    }
                } footer: {
                    if let notice { Text(notice).foregroundStyle(Color.wechatInk) }
                    if let error { Text(error).foregroundStyle(Color.alertRed) }
                    Text(kind == .email
                         ? L("绑定后可使用邮箱验证码登录或找回密码。", "Once bound, you can sign in or reset your password with this email.")
                         : L("绑定后可使用短信验证码登录或找回密码。", "Once bound, you can sign in or reset your password with this phone number."))
                }
            }
            .navigationTitle(kind == .email ? L("绑定邮箱", "Bind Email") : L("绑定手机号", "Bind Phone"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("取消", "Cancel")) { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("确认绑定", "Bind")) { Task { await submit() } }
                        .bold()
                        .disabled(!canSubmit || busy)
                }
            }
            .task(id: cooldown) {
                guard cooldown > 0 else { return }
                do { try await Task.sleep(for: .seconds(1)); cooldown -= 1 } catch {}
            }
        }
    }

    private func sendCode() async {
        guard !busy, validTarget else { return }
        busy = true; error = nil; notice = nil
        defer { busy = false }
        do {
            let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
            let res: SmsSendResult = kind == .email
                ? try await store.api.request("/auth/email/send", body: ["email": trimmed, "purpose": "bind"])
                : try await store.api.request("/auth/sms/send", body: ["phone": trimmed, "purpose": "bind"])
            cooldown = res.cooldown ?? 60
            if let dev = res.devCode, !dev.isEmpty { code = dev }
            notice = L("验证码已发送，请查收。", "Verification code sent.")
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func submit() async {
        guard !busy, canSubmit else { return }
        busy = true; error = nil; notice = nil
        defer { busy = false }
        do {
            let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
            var body: [String: String] = kind == .email ? ["email": trimmed, "code": code] : ["phone": trimmed, "code": code]
            if !password.isEmpty { body["password"] = password }
            let _: Ignored = try await store.api.request(kind == .email ? "/account/bind/email" : "/account/bind/phone", body: body)
            await store.refresh()
            onSuccess()
            dismiss()
        } catch {
            self.error = error.localizedDescription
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
                    optionalPositiveField("年龄", $profile.age)
                    optionalPositiveField("工作年限", $profile.yearsExp)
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

    private func optionalPositiveField(_ label: String, _ v: Binding<Double>) -> some View {
        let binding = Binding<Double?>(
            get: { v.wrappedValue > 0 ? v.wrappedValue : nil },
            set: { v.wrappedValue = max(0, $0 ?? 0) }
        )
        return LabeledContent(label) { TextField("未填写", value: binding, format: .number).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
    }

    private func field(_ label: String, _ v: Binding<Double>) -> some View {
        LabeledContent(label) { TextField(label, value: v, format: .number).keyboardType(.decimalPad).multilineTextAlignment(.trailing) }
    }

    private func split(_ s: String) -> [String] {
        s.split(whereSeparator: { "，,、 ".contains($0) }).map(String.init)
    }
}

struct LocalReminders: Codable {
    var morning = false
    var evening = false
    var weekly = false
    var deadlines = false
    var start = 8
    var end = 21
    var quietStart = 22
    var quietEnd = 7
    var enabled: Bool { morning || evening || weekly || deadlines }

    static func load(_ user: String) -> Self {
        guard let data = UserDefaults.standard.data(forKey: "reminders." + user),
              let preferences = try? JSONDecoder().decode(Self.self, from: data) else { return Self() }
        return preferences
    }

    static func cancel() {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        center.removeAllDeliveredNotifications()
    }

    private func quiet(_ hour: Int) -> Bool {
        quietStart < quietEnd ? (hour >= quietStart && hour < quietEnd)
            : quietStart != quietEnd && (hour >= quietStart || hour < quietEnd)
    }

    static func refresh(_ state: AppState, user: String) {
        let options = load(user)
        guard options.enabled else { return }
        options.schedule(state)
    }

    private func schedule(_ state: AppState) {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        func add(_ id: String, _ text: String, _ date: DateComponents, repeats: Bool = true) {
            let content = UNMutableNotificationContent()
            content.title = "路书"
            content.body = text
            content.sound = .default
            let trigger = UNCalendarNotificationTrigger(dateMatching: date, repeats: repeats)
            center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger), withCompletionHandler: nil)
        }
        if morning { add("action", "看看今天能先完成哪一件事。", DateComponents(hour: start, minute: 0)) }
        if evening { add("review", "花两分钟，记下今天的进展。", DateComponents(hour: end, minute: 0)) }
        if weekly { add("week", "回顾这一周，安排下一周。", DateComponents(hour: end, minute: 0, weekday: 1)) }
        if deadlines {
            let dates = Set(state.goals.filter { $0.status == "active" }.map { $0.deadline })
            for day in dates.sorted().filter({ $0 > DateUtil.today() }).prefix(50) {
                let prior = DateUtil.parse(DateUtil.add(day, days: -1))
                var parts = Calendar.current.dateComponents([.year,.month,.day], from: prior)
                parts.hour = start
                parts.minute = 0
                if let fire = Calendar.current.date(from: parts), fire > Date() {
                    add("due." + day, "有目标明天到期，请核对剩余行动。", parts, repeats: false)
                }
            }
        }
    }

    func save(_ state: AppState, user: String) async throws {
        if enabled {
            if ((morning || deadlines) && quiet(start)) || ((evening || weekly) && quiet(end)) {
                throw APIClient.ServerError(message:"提醒时间落在安静时段内，请重新选择。")
            }
            guard try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) else {
                throw APIClient.ServerError(message:"通知未授权，可在系统设置中允许路书发送通知。")
            }
        }
        UserDefaults.standard.set(try JSONEncoder().encode(self), forKey: "reminders." + user)
        if enabled { schedule(state) } else { Self.cancel() }
    }
}

private struct ReminderSettings: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let user: String
    @State private var options: LocalReminders
    init(user: String) {
        self.user = user
        _options = State(initialValue: LocalReminders.load(user))
    }
    private func hour(_ name: String, _ value: Binding<Int>) -> some View {
        Picker(name, selection: value) {
            ForEach(0..<24, id: \.self) { h in Text(String(format:"%02d:00",h)).tag(h) }
        }
    }
    var body: some View {
        Form {
            Section("行动时间") {
                Toggle("每日行动", isOn: $options.morning)
                Toggle("目标截止前一天", isOn: $options.deadlines)
                hour("提醒时间", $options.start)
            }
            Section("回顾时间") {
                Toggle("每日复盘", isOn: $options.evening)
                Toggle("周日总结", isOn: $options.weekly)
                hour("提醒时间", $options.end)
            }
            Section {
                hour("安静开始", $options.quietStart)
                hour("安静结束", $options.quietEnd)
            } footer: { Text("按本机时间提醒，起止相同表示不设安静时段。通知不显示目标或日记内容。") }
        }
        .navigationTitle("本机提醒")
        .toolbar {
            AsyncButton {
                if let state = store.state {
                    try await options.save(state, user: user)
                    dismiss()
                }
            } label: { Text("保存") }
        }
    }
}
