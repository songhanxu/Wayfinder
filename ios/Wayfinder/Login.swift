import SwiftUI
import AuthenticationServices

struct PhoneLoginView: View {
    var onTrial: (() -> Void)?

    private enum TopMode: String, CaseIterable {
        case login, register
        var title: String { self == .login ? L("登录", "Sign In") : L("注册", "Sign Up") }
    }

    private enum LoginMethod: String, CaseIterable {
        case password, code
        var title: String { self == .password ? L("密码登录", "Password") : L("验证码登录", "Code") }
    }

    private enum Channel: String, CaseIterable {
        case email, phone, username
        var title: String {
            switch self {
            case .email: return L("邮箱", "Email")
            case .phone: return L("手机号", "Phone")
            case .username: return L("用户名", "Username")
            }
        }
    }

    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var topMode: TopMode = .login
    @State private var loginMethod: LoginMethod = .password
    @State private var channel: Channel = .email

    @State private var identifier = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var username = ""
    @State private var password = ""
    @State private var confirmation = ""
    @State private var code = ""

    @State private var cooldown = 0
    @State private var busy = false
    @State private var error: String?
    @State private var notice: String?
    @State private var agreed = false
    @State private var doc: LegalView.Page?

    private var accepted: Bool { store.account?.privacyAccepted == true }
    private var canProceed: Bool { accepted || agreed }
    private var emailAvailable: Bool { store.account?.emailAvailable != false }
    private var smsAvailable: Bool { store.account?.smsAvailable != false }
    private var anyCodeAvailable: Bool { emailAvailable || smsAvailable }

    private var validPhone: Bool { phone.count == 11 && phone.hasPrefix("1") }
    private var validEmail: Bool {
        let s = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let at = s.firstIndex(of: "@") else { return false }
        let domain = s[s.index(after: at)...]
        return !s[..<at].isEmpty && domain.contains(".") && !domain.hasSuffix(".") && !s.contains(" ")
    }

    private var availableCodeChannels: [Channel] {
        var list: [Channel] = []
        if emailAvailable { list.append(.email) }
        if smsAvailable { list.append(.phone) }
        return list
    }

    private var availableRegisterChannels: [Channel] {
        var list: [Channel] = []
        if emailAvailable { list.append(.email) }
        if smsAvailable { list.append(.phone) }
        if store.account?.passwordRegistration != false { list.append(.username) }
        return list.isEmpty ? [.username] : list
    }

    private var activeCodeChannel: Channel {
        if availableCodeChannels.contains(channel) { return channel }
        return availableCodeChannels.first ?? .email
    }

    private var activeRegisterChannel: Channel {
        if availableRegisterChannels.contains(channel) { return channel }
        return availableRegisterChannels.first ?? .email
    }

    private var valid: Bool {
        if topMode == .login {
            if loginMethod == .password {
                return !identifier.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && password.count >= 8
            }
            return (activeCodeChannel == .email ? validEmail : validPhone) && code.count == 6
        } else {
            guard password.count >= 8, password == confirmation else { return false }
            switch activeRegisterChannel {
            case .email: return validEmail && code.count == 6
            case .phone: return validPhone && code.count == 6
            case .username: return !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && store.account?.passwordRegistration != false
            }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 10) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 18, style: .continuous)
                                .fill(Color.wechat.opacity(0.14))
                                .frame(width: 64, height: 64)
                            Image(systemName: "location.north.circle.fill")
                                .font(.system(size: 36))
                                .foregroundStyle(Color.wechat)
                        }
                        Text(L("路书", "Wayfinder")).font(.caption.weight(.semibold)).foregroundStyle(Color.wechatInk)
                        Text(L("把目标走到终点", "See every goal through")).font(.title.bold())
                        Text(L("从一个目标，到每天做得到的行动。", "From one clear goal to doable daily actions."))
                            .foregroundStyle(.secondary).font(.subheadline)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)

                if !accepted {
                    Section {
                        Toggle(L("我已阅读并同意以下协议", "I have read and agree to the following"), isOn: $agreed)
                            .font(.subheadline)
                        HStack {
                            Button(L("用户协议", "Terms of Service")) { doc = .terms }
                            Text("·").foregroundStyle(.tertiary)
                            Button(L("隐私政策", "Privacy Policy")) { doc = .privacy }
                        }.buttonStyle(.borderless).font(.subheadline)
                    } footer: {
                        if !agreed {
                            Text(L("请先勾选同意《用户协议》和《隐私政策》，即可登录、注册或直接体验。", "Please agree to the Terms and Privacy Policy to sign in, sign up, or try as a guest."))
                                .foregroundStyle(Color.amber)
                        }
                    }
                }

                if onTrial != nil {
                    Section {
                        Button { Task { await perform(trial: true) } } label: {
                            Text(L("先用自己的目标试试", "Try with your own goal first"))
                                .font(.subheadline.weight(.medium))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                        }.buttonStyle(.borderedProminent).disabled(!canProceed)
                        Text(L("访客记录保存在服务器，依靠本机凭证访问。换机前可在「我的」里升级正式账号。", "Guest data is stored on the server for this device. Upgrade to a full account in Me anytime."))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    .listRowBackground(Color.clear)
                }

                Section {
                    Picker(L("操作", "Mode"), selection: $topMode) {
                        ForEach(TopMode.allCases, id: \.self) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: topMode) { _, _ in resetTransient() }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
                .listRowSeparator(.hidden)

                if topMode == .login && anyCodeAvailable {
                    Section {
                        Picker(L("登录方式", "Sign-In Method"), selection: $loginMethod) {
                            ForEach(LoginMethod.allCases, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: loginMethod) { _, _ in resetTransient() }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                }

                if topMode == .login && loginMethod == .code && availableCodeChannels.count > 1 {
                    Section {
                        Picker(L("验证渠道", "Channel"), selection: $channel) {
                            ForEach(availableCodeChannels, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: channel) { _, _ in code = ""; error = nil; notice = nil }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                }

                if topMode == .register && availableRegisterChannels.count > 1 {
                    Section {
                        Picker(L("注册方式", "Sign-Up Method"), selection: $channel) {
                            ForEach(availableRegisterChannels, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: channel) { _, _ in code = ""; error = nil; notice = nil }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                }

                Section {
                    if topMode == .login {
                        if loginMethod == .password {
                            TextField(L("手机号 / 邮箱 / 用户名", "Phone, Email, or Username"), text: $identifier)
                                .textContentType(.username)
                                .keyboardType(.emailAddress)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                            SecureField(L("密码", "Password"), text: $password)
                                .textContentType(.password)
                        } else {
                            codeTargetFields(for: activeCodeChannel)
                        }
                    } else {
                        switch activeRegisterChannel {
                        case .email:
                            codeTargetFields(for: .email)
                        case .phone:
                            codeTargetFields(for: .phone)
                        case .username:
                            TextField(L("用户名（4–24 位字母、数字或下划线）", "Username (4–24 letters, digits, _)"), text: $username)
                                .textContentType(.username)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                        }
                        SecureField(L("设置密码（至少 8 位）", "Set password (min 8 chars)"), text: $password)
                            .textContentType(.newPassword)
                        SecureField(L("再次输入密码", "Confirm password"), text: $confirmation)
                            .textContentType(.newPassword)
                    }
                } footer: {
                    formFooter
                }

                if topMode == .login && loginMethod == .password {
                    NavigationLink(L("忘记密码？", "Forgot password?")) {
                        PasswordResetView()
                    }
                    .disabled(!canProceed)
                }

                Section {
                    if let notice {
                        Text(notice).foregroundStyle(Color.wechatInk).font(.footnote)
                    }
                    if let error {
                        Text(error).foregroundStyle(Color.alertRed).font(.footnote)
                    }
                    Button {
                        Task { await perform() }
                    } label: {
                        Group {
                            if busy { ProgressView().tint(.white) }
                            else { Text(topMode == .register ? L("注册并登录", "Sign Up & Continue") : L("登录", "Sign In")).bold() }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 14)
                        .foregroundStyle(.white)
                        .background(Color.wechat, in: RoundedRectangle(cornerRadius: 13))
                    }
                    .disabled(!valid || !canProceed)
                    .opacity(valid && canProceed ? 1 : 0.45)

                    if store.account?.appleAvailable != false {
                        HStack {
                            Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 0.5)
                            Text(L("或", "or")).font(.caption).foregroundStyle(.secondary)
                            Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 0.5)
                        }
                        .padding(.vertical, 4)

                        SignInWithAppleButton(.continue) { request in
                            request.requestedScopes = [.fullName, .email]
                        } onCompletion: { result in
                            Task { await handleAppleSignIn(result) }
                        }
                        .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
                        .frame(height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                        .disabled(!canProceed || busy)
                        .opacity(canProceed && !busy ? 1 : 0.45)
                    }
                }
                .buttonStyle(.borderless)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
                .listRowSeparator(.hidden)
            }
            .scrollDismissesKeyboard(.interactively)
            .disabled(busy)
            .interactiveDismissDisabled(busy)
            .sheet(item: $doc) { LegalView(page: $0) }
            .toolbar {
                if onTrial == nil {
                    ToolbarItem(placement: .cancellationAction) { Button(L("取消", "Cancel")) { dismiss() }.disabled(busy) }
                }
            }
            .onAppear {
                if !emailAvailable && smsAvailable { channel = .phone }
                else if !emailAvailable && !smsAvailable { channel = .username }
            }
            .task(id: cooldown) {
                guard cooldown > 0 else { return }
                do { try await Task.sleep(for: .seconds(1)); cooldown -= 1 } catch {}
            }
        }
    }

    @ViewBuilder
    private func codeTargetFields(for target: Channel) -> some View {
        if target == .phone {
            HStack {
                Text("+86").foregroundStyle(.secondary)
                TextField(L("11 位中国大陆手机号", "11-digit phone number"), text: $phone)
                    .keyboardType(.numberPad)
                    .textContentType(.telephoneNumber)
                    .onChange(of: phone) { _, v in phone = String(v.filter(\.isNumber).prefix(11)); code = "" }
            }
        } else {
            TextField(L("邮箱地址", "Email address"), text: $email)
                .keyboardType(.emailAddress)
                .textContentType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
        }
        HStack {
            TextField(L("6 位验证码", "6-digit code"), text: $code)
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .onChange(of: code) { _, v in code = String(v.filter(\.isNumber).prefix(6)) }
            Button(cooldown > 0 ? L("\(cooldown) 秒后重发", "Resend (\(cooldown)s)") : L("获取验证码", "Send Code")) {
                Task { await perform(sendCode: true) }
            }
            .buttonStyle(.borderless)
            .disabled(!(target == .email ? validEmail : validPhone) || cooldown > 0 || !canProceed)
        }
    }

    @ViewBuilder
    private var formFooter: some View {
        if topMode == .register {
            VStack(alignment: .leading, spacing: 4) {
                if !password.isEmpty {
                    let strong = password.count >= 8 && password.contains(where: \.isLetter) && password.contains(where: \.isNumber)
                    Label(
                        password.count < 8
                            ? L("密码还需至少 \(8 - password.count) 位", "Password needs at least \(8 - password.count) more character(s)")
                            : (strong ? L("密码强度良好", "Strong password") : L("已满足最低长度，建议组合字母与数字", "Meets minimum length; mixing letters & numbers is recommended")),
                        systemImage: password.count >= 8 ? "checkmark.circle.fill" : "info.circle"
                    )
                    .foregroundStyle(password.count >= 8 ? Color.wechatInk : Color.amber)
                }
                if !confirmation.isEmpty && confirmation != password {
                    Text(L("两次密码不一致", "Passwords do not match")).foregroundStyle(Color.alertRed)
                }
                switch activeRegisterChannel {
                case .email:
                    Text(L("通过邮箱验证码完成注册，支持密码或验证码登录，注册后自动保留试用记录。", "Verify your email to register. Sign in with password or code anytime; guest data is preserved."))
                case .phone:
                    Text(L("通过短信验证码完成注册，支持密码或验证码登录，注册后自动保留试用记录。", "Verify your phone to register. Sign in with password or code anytime; guest data is preserved."))
                case .username:
                    Text(L("用户名以英文字母开头，限 4–24 位字母、数字或下划线。注册后保留试用记录。", "Username must start with a letter (4–24 chars). Guest data is preserved."))
                }
            }
        } else if loginMethod == .code {
            Text(L("新账号验证后自动注册并保留试用记录；登录已有账号不会合并试用记录。", "New accounts are created automatically keeping guest data; signing into an existing account switches directly."))
        } else if store.state != nil {
            Text(L("支持已注册的手机号、邮箱或用户名登录。登录已有账号不会合并试用记录。", "Sign in with your phone, email, or username. Existing accounts do not merge guest data."))
        }
    }

    private func resetTransient() {
        error = nil
        notice = nil
        password = ""
        confirmation = ""
        code = ""
    }

    private func perform(trial: Bool = false, sendCode: Bool = false) async {
        guard !busy, canProceed else { return }
        busy = true
        error = nil
        notice = nil
        defer { busy = false }
        if !accepted {
            await store.acceptPrivacy()
            guard accepted, store.state != nil else { error = store.error ?? L("请重试", "Please try again"); return }
        }
        if trial { onTrial?(); return }
        do {
            if sendCode {
                let targetChannel = topMode == .register ? activeRegisterChannel : activeCodeChannel
                if targetChannel == .phone {
                    let result: SmsSendResult = try await store.api.request("/auth/sms/send", body: ["phone": phone, "purpose": "login"])
                    cooldown = result.cooldown ?? 60
                    if let dev = result.devCode, !dev.isEmpty { code = dev }
                    notice = L("验证码已发送至手机号", "Verification code sent via SMS")
                } else {
                    let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
                    let result: SmsSendResult = try await store.api.request("/auth/email/send", body: ["email": trimmed, "purpose": "login"])
                    cooldown = result.cooldown ?? 60
                    if let dev = result.devCode, !dev.isEmpty { code = dev }
                    notice = L("验证码已发送至邮箱，请查收（含垃圾邮件箱）", "Verification code sent. Please check your inbox (and spam folder).")
                }
                return
            }

            guard valid else { return }
            let result: LoginResult
            if topMode == .login {
                if loginMethod == .password {
                    result = try await store.api.request("/auth/password/login", body: [
                        "identifier": identifier.trimmingCharacters(in: .whitespacesAndNewlines),
                        "password": password,
                    ])
                } else if activeCodeChannel == .phone {
                    result = try await store.api.request("/auth/sms/login", body: ["phone": phone, "code": code])
                } else {
                    result = try await store.api.request("/auth/email/login", body: [
                        "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
                        "code": code,
                    ])
                }
            } else {
                switch activeRegisterChannel {
                case .email:
                    result = try await store.api.request("/auth/email/register", body: [
                        "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
                        "code": code,
                        "password": password,
                    ])
                case .phone:
                    result = try await store.api.request("/auth/sms/register", body: [
                        "phone": phone,
                        "code": code,
                        "password": password,
                    ])
                case .username:
                    result = try await store.api.request("/auth/password/register", body: [
                        "username": username.trimmingCharacters(in: .whitespacesAndNewlines),
                        "password": password,
                    ])
                }
            }
            await store.signIn(token: result.token)
            if onTrial == nil { dismiss() }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func handleAppleSignIn(_ result: Result<ASAuthorization, Error>) async {
        guard !busy, canProceed else { return }
        switch result {
        case .failure(let err):
            if (err as? ASAuthorizationError)?.code == .canceled { return }
            self.error = err.localizedDescription
        case .success(let auth):
            guard let credential = auth.credential as? ASAuthorizationAppleIDCredential,
                  let tokenData = credential.identityToken,
                  let identityToken = String(data: tokenData, encoding: .utf8) else {
                self.error = L("未能获取 Apple 登录凭据，请重试", "Could not retrieve Apple Sign-In credential.")
                return
            }
            busy = true
            error = nil
            defer { busy = false }
            if !accepted {
                await store.acceptPrivacy()
                guard accepted, store.state != nil else { error = store.error ?? L("请重试", "Please try again"); return }
            }
            let formatter = PersonNameComponentsFormatter()
            let fullName = credential.fullName.map { formatter.string(from: $0).trimmingCharacters(in: .whitespacesAndNewlines) } ?? ""
            do {
                var body: [String: String] = ["identityToken": identityToken]
                if !fullName.isEmpty { body["fullName"] = fullName }
                let loginRes: LoginResult = try await store.api.request("/auth/apple", body: body)
                await store.signIn(token: loginRes.token)
                if onTrial == nil { dismiss() }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// 统一找回密码页：支持邮箱验证码、手机验证码、以及旧版一次性恢复码
struct PasswordResetView: View {
    private enum ResetChannel: String, CaseIterable {
        case email, phone, recovery
        var title: String {
            switch self {
            case .email: return L("邮箱找回", "Email")
            case .phone: return L("手机找回", "Phone")
            case .recovery: return L("恢复码", "Recovery Code")
            }
        }
    }

    @EnvironmentObject private var store: Store
    @State private var channel: ResetChannel = .email
    @State private var target = ""
    @State private var code = ""
    @State private var password = ""
    @State private var repeatPassword = ""
    @State private var cooldown = 0
    @State private var busy = false
    @State private var error: String?
    @State private var notice: String?
    @State private var finished = false

    private var channels: [ResetChannel] {
        var list: [ResetChannel] = []
        if store.account?.emailAvailable != false { list.append(.email) }
        if store.account?.smsAvailable != false { list.append(.phone) }
        list.append(.recovery)
        return list
    }

    private var activeChannel: ResetChannel {
        channels.contains(channel) ? channel : (channels.first ?? .recovery)
    }

    private var validTarget: Bool {
        let s = target.trimmingCharacters(in: .whitespacesAndNewlines)
        switch activeChannel {
        case .email: return s.contains("@") && s.contains(".")
        case .phone: return s.filter(\.isNumber).count == 11
        case .recovery: return !s.isEmpty
        }
    }

    var body: some View {
        Form {
            if finished {
                Section {
                    Label(L("密码已重置，所有设备需要重新登录，请返回登录页。", "Password reset. All devices have been signed out — please return to Sign In."), systemImage: "checkmark.circle.fill")
                        .foregroundStyle(Color.wechatInk)
                }
            } else {
                if channels.count > 1 {
                    Section {
                        Picker(L("找回方式", "Method"), selection: $channel) {
                            ForEach(channels, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: channel) { _, _ in target = ""; code = ""; error = nil; notice = nil }
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }

                Section {
                    switch activeChannel {
                    case .email:
                        TextField(L("注册邮箱", "Registered email"), text: $target)
                            .keyboardType(.emailAddress).textContentType(.emailAddress)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    case .phone:
                        HStack {
                            Text("+86").foregroundStyle(.secondary)
                            TextField(L("注册手机号", "Registered phone"), text: $target)
                                .keyboardType(.numberPad)
                                .onChange(of: target) { _, v in target = String(v.filter(\.isNumber).prefix(11)) }
                        }
                    case .recovery:
                        TextField(L("用户名", "Username"), text: $target)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }

                    if activeChannel == .recovery {
                        SecureField(L("一次性恢复码", "One-time recovery code"), text: $code)
                    } else {
                        HStack {
                            TextField(L("6 位验证码", "6-digit code"), text: $code)
                                .keyboardType(.numberPad)
                                .onChange(of: code) { _, v in code = String(v.filter(\.isNumber).prefix(6)) }
                            Button(cooldown > 0 ? L("\(cooldown) 秒后重发", "Resend (\(cooldown)s)") : L("获取验证码", "Send Code")) {
                                Task { await sendResetCode() }
                            }
                            .buttonStyle(.borderless)
                            .disabled(!validTarget || cooldown > 0 || busy)
                        }
                    }

                    SecureField(L("新密码（8–128 位）", "New password (8–128 chars)"), text: $password)
                        .textContentType(.newPassword)
                    SecureField(L("确认新密码", "Confirm new password"), text: $repeatPassword)
                        .textContentType(.newPassword)
                } footer: {
                    if let notice { Text(notice).foregroundStyle(Color.wechatInk) }
                    if let error { Text(error).foregroundStyle(Color.alertRed) }
                    if !repeatPassword.isEmpty && password != repeatPassword {
                        Text(L("两次输入的新密码不一致", "Passwords do not match")).foregroundStyle(Color.alertRed)
                    }
                }

                Section {
                    Button {
                        Task { await submitReset() }
                    } label: {
                        if busy { ProgressView() }
                        else { Text(L("重置密码并退出所有设备", "Reset Password & Sign Out All Devices")) }
                    }
                    .disabled(busy || !validTarget || code.isEmpty || password.count < 8 || password != repeatPassword)
                }
            }
        }
        .navigationTitle(L("找回密码", "Reset Password"))
        .onAppear { channel = channels.first ?? .recovery }
        .task(id: cooldown) {
            guard cooldown > 0 else { return }
            do { try await Task.sleep(for: .seconds(1)); cooldown -= 1 } catch {}
        }
    }

    private func sendResetCode() async {
        guard !busy, validTarget else { return }
        busy = true; error = nil; notice = nil
        defer { busy = false }
        do {
            let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
            let res: SmsSendResult = activeChannel == .email
                ? try await store.api.request("/auth/email/send", body: ["email": trimmed, "purpose": "reset_password"])
                : try await store.api.request("/auth/sms/send", body: ["phone": trimmed, "purpose": "reset_password"])
            cooldown = res.cooldown ?? 60
            if let dev = res.devCode, !dev.isEmpty { code = dev }
            notice = L("如该账号存在，验证码已发送，请查收。", "If this account exists, a verification code has been sent.")
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func submitReset() async {
        guard !busy else { return }
        busy = true; error = nil; notice = nil
        defer { busy = false }
        do {
            let trimmed = target.trimmingCharacters(in: .whitespacesAndNewlines)
            if activeChannel == .recovery {
                let _: Ignored = try await store.api.request("/auth/password/recover", body: [
                    "username": trimmed, "password": password, "code": code.trimmingCharacters(in: .whitespacesAndNewlines),
                ])
            } else {
                let _: Ignored = try await store.api.request("/auth/password/reset", body: [
                    "target": trimmed, "code": code, "password": password,
                ])
            }
            password = ""; repeatPassword = ""; code = ""
            finished = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct RecoveryView: View {
    @EnvironmentObject private var store: Store
    let issuing: Bool
    @State private var username = ""
    @State private var password = ""
    @State private var repeatPassword = ""
    @State private var code = ""
    @State private var finished = false
    private struct Issued: Decodable { var code: String }

    var body: some View {
        Form {
            if finished {
                if issuing {
                    Section {
                        Text(code).font(.body.monospaced()).textSelection(.enabled).privacySensitive()
                    } footer: { Text(L("仅显示一次。请保存到密码管理器，切勿发给他人。修改密码、重新生成或使用后失效。", "Shown only once. Save to a password manager and never share it.")) }
                } else {
                    Text(L("密码已重置，所有设备需要重新登录。请返回登录页。", "Password reset. Please sign in again."))
                }
            } else {
                Section {
                    if !issuing {
                        TextField(L("账号", "Username"), text: $username).textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField(L("一次性恢复码", "One-time recovery code"), text: $code)
                    }
                    SecureField(issuing ? L("当前密码", "Current password") : L("新密码（8–128 位）", "New password (8–128 chars)"), text: $password)
                    if !issuing { SecureField(L("确认新密码", "Confirm new password"), text: $repeatPassword) }
                } footer: {
                    Text(issuing ? L("生成后旧恢复码立即失效。请妥善保管，持有码的人可以重置密码。", "Generating a new code immediately invalidates the old one.") : L("需要此前在账号安全中生成的恢复码。", "Requires a recovery code generated in Account & Security."))
                }
                AsyncButton {
                    if issuing {
                        let result: Issued = try await store.call("/auth/password/recovery-code", body: ["password": password], as: Issued.self)
                        code = result.code
                    } else {
                        if store.account?.privacyAccepted != true {
                            await store.acceptPrivacy()
                            guard store.account?.privacyAccepted == true else { return }
                        }
                        let _: Ignored = try await store.call("/auth/password/recover", body: ["username": username, "password": password, "code": code], as: Ignored.self)
                        code = ""
                    }
                    password = ""
                    repeatPassword = ""
                    finished = true
                } label: { Text(issuing ? L("生成恢复码", "Generate Recovery Code") : L("重置密码并退出所有设备", "Reset Password & Sign Out")) }
                    .disabled(password.isEmpty || (!issuing && (code.isEmpty || username.isEmpty || password != repeatPassword)))
            }
        }.navigationTitle(issuing ? L("一次性恢复码", "Recovery Code") : L("重置密码", "Reset Password"))
    }
}
