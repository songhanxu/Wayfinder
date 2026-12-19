import SwiftUI

/// 支持手机号验证码登录与管理员账号密码登录
struct PhoneLoginView: View {
    private enum LoginMode: String, CaseIterable {
        case sms = "手机号登录"
        case password = "账号密码"
    }

    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var mode: LoginMode = .password
    @State private var phone = ""
    @State private var code = ""
    @State private var username = ""
    @State private var password = ""
    @State private var cooldown = 0
    @State private var sending = false
    @State private var logging = false
    @State private var error: String?
    @State private var devCode: String?
    @State private var timer: Task<Void, Never>?
    @FocusState private var field: Field?

    private enum Field { case phone, code, username, password }

    private var digits: String { phone.filter(\.isNumber) }
    private var phoneOK: Bool { digits.count == 11 && digits.hasPrefix("1") }
    private var codeOK: Bool { code.filter(\.isNumber).count == 6 }
    private var passwordOK: Bool {
        !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && password.count >= 8
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(mode == .password ? "账号密码登录" : "手机号登录").font(.title2.bold())
                        Text(mode == .password
                             ? "使用服务端配置的管理员账号密码登录，数据跨设备同步。"
                             : "没注册过的手机号会自动注册。登录后数据跟着账号走，换手机也不会丢。")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 6)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())

                    Picker("登录方式", selection: $mode) {
                        ForEach(LoginMode.allCases, id: \.self) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                    .onChange(of: mode) { _, _ in error = nil }
                }

                if mode == .password {
                    Section {
                        TextField("账号名", text: $username)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .focused($field, equals: .username)
                        SecureField("密码（至少 8 位）", text: $password)
                            .focused($field, equals: .password)
                            .submitLabel(.go)
                            .onSubmit {
                                if passwordOK { Task { await loginWithPassword() } }
                            }
                    } footer: {
                        if let error {
                            Text(error).foregroundStyle(Color.alertRed)
                        }
                    }

                    Section {
                        Button {
                            Task { await loginWithPassword() }
                        } label: {
                            HStack {
                                Spacer()
                                if logging { ProgressView().tint(.white) } else { Text("登录").bold() }
                                Spacer()
                            }
                        }
                        .listRowBackground(passwordOK ? Color.wechat : Color.wechat.opacity(0.4))
                        .foregroundStyle(.white)
                        .disabled(!passwordOK || logging)
                    }
                } else {
                    Section {
                        HStack {
                            Text("+86").foregroundStyle(.secondary)
                            TextField("手机号", text: $phone)
                                .keyboardType(.numberPad)
                                .textContentType(.telephoneNumber)
                                .focused($field, equals: .phone)
                                .onChange(of: phone) { _, v in
                                    let d = String(v.filter(\.isNumber).prefix(11))
                                    if d != v { phone = d }
                                }
                        }
                        HStack {
                            TextField("6 位验证码", text: $code)
                                .keyboardType(.numberPad)
                                .textContentType(.oneTimeCode)
                                .focused($field, equals: .code)
                                .onChange(of: code) { _, v in
                                    let d = String(v.filter(\.isNumber).prefix(6))
                                    if d != v { code = d }
                                    if d.count == 6 && phoneOK { Task { await loginWithSMS() } }
                                }
                            Button {
                                Task { await send() }
                            } label: {
                                if sending { ProgressView().controlSize(.small) } else { Text(cooldown > 0 ? "\(cooldown) 秒后重发" : "获取验证码") }
                            }
                            .disabled(!phoneOK || cooldown > 0 || sending)
                            .foregroundStyle(phoneOK && cooldown == 0 ? Color.wechatInk : .secondary)
                            .monospacedDigit()
                        }
                    } footer: {
                        if let devCode {
                            Text("服务器还没接短信服务，开发模式下验证码是 \(devCode)，已自动填好。")
                        } else if let error {
                            Text(error).foregroundStyle(Color.alertRed)
                        }
                    }

                    Section {
                        Button {
                            Task { await loginWithSMS() }
                        } label: {
                            HStack {
                                Spacer()
                                if logging { ProgressView().tint(.white) } else { Text("登录").bold() }
                                Spacer()
                            }
                        }
                        .listRowBackground(phoneOK && codeOK ? Color.wechat : Color.wechat.opacity(0.4))
                        .foregroundStyle(.white)
                        .disabled(!phoneOK || !codeOK || logging)
                    } footer: {
                        Text("现在这台设备上的数据会跟着第一次登录的手机号一起保留。")
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
            .onAppear { field = mode == .password ? .username : .phone }
            .onDisappear { timer?.cancel() }
        }
    }

    private func send() async {
        error = nil
        sending = true
        defer { sending = false }
        do {
            let r: SmsSendResult = try await store.api.request("/auth/sms/send", method: "POST", body: ["phone": digits])
            devCode = r.devCode
            if let c = r.devCode { code = c } else { field = .code }
            startCooldown(r.cooldown ?? 60)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func startCooldown(_ s: Int) {
        cooldown = s
        timer?.cancel()
        timer = Task { @MainActor in
            while cooldown > 0 && !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                cooldown -= 1
            }
        }
    }

    private func loginWithSMS() async {
        error = nil
        logging = true
        defer { logging = false }
        do {
            let r: LoginResult = try await store.api.request("/auth/sms/login", method: "POST", body: ["phone": digits, "code": code])
            await store.signIn(token: r.token)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loginWithPassword() async {
        error = nil
        logging = true
        defer { logging = false }
        do {
            let cleanUser = username.trimmingCharacters(in: .whitespacesAndNewlines)
            let r: LoginResult = try await store.api.request("/auth/password/login", method: "POST", body: ["username": cleanUser, "password": password])
            await store.signIn(token: r.token)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
