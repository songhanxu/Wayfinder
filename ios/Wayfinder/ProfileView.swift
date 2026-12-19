import SwiftUI

struct ProfileView: View {
    @EnvironmentObject var store: Store
    @State private var editing = false
    @State private var newMemory = ""
    @State private var server = ""
    @State private var confirm: Confirm?
    @State private var loggingIn = false
    @State private var legal: LegalView.Page?
    @State private var showRecords = false
    @State private var cloudError: String?

    enum Confirm: Identifiable { case reset, logout, deleteAccount; var id: Self { self } }

    var body: some View {
        NavigationStack {
            if let s = store.state {
                let p = s.profile
                List {
                    Section {
                        HStack(spacing: 14) {
                            Text(String((p.name.isEmpty ? "我" : p.name).prefix(1)))
                                .font(.title2.bold()).foregroundStyle(.white)
                                .frame(width: 60, height: 60).background(Color.wechat, in: RoundedRectangle(cornerRadius: 10))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name.isEmpty ? "我的画像" : p.name).font(.title3.bold())
                                Text([p.occupation, "\(Int(p.age)) 岁", "工作 \(Int(p.yearsExp)) 年"].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)
                        Button("编辑资料") { editing = true }
                    } footer: { Text("我对你的了解都在这里。你可以决定哪些信息允许 AI 使用，也可以随时修改或删除。") }

                    Section {
                        if store.loggedIn {
                            LabeledContent("手机号", value: store.account?.phone ?? "已登录")
                            Button("退出登录") { confirm = .logout }
                        } else {
                            Button { loggingIn = true } label: {
                                HStack(spacing: 14) {
                                    Image(systemName: "iphone").foregroundStyle(.white).frame(width: 32, height: 32).background(Color.wechat, in: RoundedRectangle(cornerRadius: 8))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("手机号登录").foregroundStyle(.primary)
                                        Text("登录后数据跟着账号走，换手机也不会丢").font(.footnote).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                                }
                            }
                        }
                    } header: { Text("账号") }

                    Section {
                        NavigationLink { JournalView() } label: {
                            HStack(spacing: 14) {
                                Image(systemName: "book.fill").foregroundStyle(.white).frame(width: 32, height: 32).background(Color.wechat, in: RoundedRectangle(cornerRadius: 8))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("记录")
                                    Text("复盘时间线，以及哪些生活因素在影响你的目标").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                        NavigationLink { ExploreView() } label: {
                            HStack(spacing: 14) {
                                Image(systemName: "binoculars.fill").foregroundStyle(.white).frame(width: 32, height: 32).background(Color.wechatLink, in: RoundedRectangle(cornerRadius: 8))
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("探索")
                                    Text("人生模拟器、情境对话训练等实验工具").font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    Section("基本情况") {
                        LabeledContent("每周可投入", value: "\(p.weeklyHours.formatted()) 小时")
                        LabeledContent("学历", value: p.education.isEmpty ? "未填写" : p.education)
                        LabeledContent("年收入", value: p.annualIncome.map { "\($0.formatted()) 万" } ?? "未填写")
                        LabeledContent("资产", value: p.assets.map { "\($0.formatted()) 万" } ?? "未填写")
                        if !p.skills.isEmpty { LabeledContent("技能", value: p.skills.joined(separator: "、")) }
                        if !p.priorities.isEmpty { LabeledContent("看重", value: p.priorities.joined(separator: "、")) }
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
                                    Text("\(Labels.memory[m.category] ?? "") · \(m.source == "user" ? "你填写的" : m.source == "journal" ? "来自日记" : "路书发现")").font(.caption).foregroundStyle(.secondary)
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
                    } footer: { Text("开关关闭后 AI 不会使用这条记忆；左滑删除。") }

                    Section {
                        if let info = store.account, info.aiAvailable == true {
                            Toggle("允许使用云端 AI", isOn: Binding(get: { info.aiConsent == true }, set: { enabled in
                                Task {
                                    do { try await store.setCloudAI(enabled); cloudError = nil }
                                    catch { cloudError = error.localizedDescription }
                                }
                            }))
                            Text("开启后，将按需向 \(info.aiProvider ?? "模型服务商") 发送对话、画像、目标、习惯及已授权的记忆、复盘和财务信息。可随时关闭，改用规则分析。")
                                .font(.footnote).foregroundStyle(.secondary)
                            if let cloudError { Text(cloudError).foregroundStyle(.red) }
                            if info.aiConsent == true { LabeledContent("今日剩余模型调用", value: "\(info.aiRemaining ?? 0) 次") }
                        }
                        LabeledContent("分析方式", value: store.llm.enabled ? (store.llm.model ?? "云端 AI") : "规则分析")
                        #if DEBUG
                        HStack {
                            TextField("服务器地址", text: $server).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                            AsyncButton {
                                if store.serverURL != server { store.setToken(nil); store.serverURL = server }
                                await store.boot()
                            } label: { Text("连接") }
                        }
                        #endif
                    } header: { Text("数据与模型") } footer: {
                        #if DEBUG
                        Text("真机使用时，把地址改成运行后端的电脑的局域网 IP，例如 http://192.168.1.10:8787。")
                        #else
                        Text("")
                        #endif
                    }

                    Section {
                        Button("在网页上查看我的记录") { showRecords = true }
                        Button("隐私政策") { legal = .privacy }
                        Button("用户协议") { legal = .terms }
                    } header: { Text("关于") }

                    Section {
                        if store.demo {
                            AsyncButton { try await store.act("/demo/exit") } label: { Text("退出示例，回到我的数据") }
                            AsyncButton { try await store.act("/demo") } label: { Text("重置示例") }
                        } else {
                            AsyncButton { try await store.act("/demo") } label: { Text("查看示例数据") }
                            Button("清空所有数据", role: .destructive) { confirm = .reset }
                            if store.loggedIn { Button("注销账号", role: .destructive) { confirm = .deleteAccount } }
                        }
                    }
                }
                .listStyle(.insetGrouped)
                .navigationTitle("我的")
                .sheet(isPresented: $editing) { EditProfileSheet(profile: p) }
                .onAppear { server = store.serverURL }
                .sheet(isPresented: $loggingIn) { PhoneLoginView() }
                .sheet(item: $legal) { LegalView(page: $0) }
                .sheet(isPresented: $showRecords) { RecordsWebView() }
                #if DEBUG
                // 调试用：启动参数 -login YES 直接打开登录页，方便截图
                .onAppear { if UserDefaults.standard.bool(forKey: "login") && !store.loggedIn { loggingIn = true } }
                #endif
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
        }
    }

    private var confirmTitle: String {
        switch confirm {
        case .logout: return "退出后这台设备会回到未登录状态，账号里的数据仍然保留，重新登录即可看到"
        case .deleteAccount: return "账号和它的全部数据（目标、复盘、记忆）都会被永久删除，无法恢复"
        default: return "目标、日记、记忆都会被删除，无法恢复"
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
