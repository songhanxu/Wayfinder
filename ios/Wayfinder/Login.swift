import SwiftUI

struct PhoneLoginView: View {
    var onTrial: (() -> Void)?
    private enum Mode: String, CaseIterable {
        case login = "登录", register = "注册", sms = "短信登录"
        var title: String {
            switch self {
            case .login: return L("登录", "Sign In")
            case .register: return L("注册", "Sign Up")
            case .sms: return L("短信登录", "SMS")
            }
        }
    }
    @EnvironmentObject private var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var mode: Mode = .login
    @State private var username = ""
    @State private var password = ""
    @State private var confirmation = ""
    @State private var phone = ""
    @State private var code = ""
    @State private var cooldown = 0
    @State private var busy = false
    @State private var error: String?
    @State private var agreed = false
    @State private var doc: LegalView.Page?

    private var accepted: Bool { store.account?.privacyAccepted == true }
    private var canProceed: Bool { accepted || agreed }
    private var validPhone: Bool { phone.count == 11 && phone.hasPrefix("1") }
    private var registering: Bool { mode == .register }
    private var valid: Bool {
        if mode == .sms { return validPhone && code.count == 6 }
        guard !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, password.count >= 8 else { return false }
        return !registering || (password == confirmation && store.account?.passwordRegistration == true)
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
                        Text(L("从一个目标，到每天做得到的行动。", "From one clear goal to doable daily actions.")).foregroundStyle(.secondary).font(.subheadline)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 16)
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                if !accepted {
                    Section {
                        Toggle("我已阅读并同意以下协议", isOn: $agreed).font(.subheadline)
                        HStack {
                            Button("用户协议") { doc = .terms }
                            Text("·").foregroundStyle(.tertiary)
                            Button("隐私政策") { doc = .privacy }
                        }.buttonStyle(.borderless).font(.subheadline)
                    } footer: {
                        if !agreed {
                            Text("请先勾选同意《用户协议》和《隐私政策》，即可登录、注册或直接体验。").foregroundStyle(Color.amber)
                        }
                    }
                }
                Section {
                    if onTrial != nil {
                        Button { Task { await perform(trial: true) } } label: {
                            Text("用自己的目标试试").font(.subheadline.weight(.medium)).frame(maxWidth: .infinity).padding(.vertical, 12)
                        }.buttonStyle(.borderedProminent).disabled(!canProceed)
                        Text("访客记录保存在服务器，依靠本机凭证访问。换机前可在「我的」里升级正式账号。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .listRowBackground(Color.clear)
                Section {
                    Picker("账号", selection: $mode) {
                        ForEach(Mode.allCases.filter { $0 != .sms || store.account?.smsAvailable != false }, id: \.self) {
                            Text($0.title).tag($0)
                        }
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: mode) { _, _ in error = nil; password = ""; confirmation = ""; code = "" }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
                .listRowSeparator(.hidden)

                Section {
                    if mode == .sms {
                        HStack {
                            Text("+86").foregroundStyle(.secondary)
                            TextField("手机号", text: $phone).keyboardType(.numberPad).textContentType(.telephoneNumber)
                                .onChange(of: phone) { _, v in phone = String(v.filter(\.isNumber).prefix(11)); code = "" }
                        }
                        HStack {
                            TextField("6 位验证码", text: $code).keyboardType(.numberPad).textContentType(.oneTimeCode)
                                .onChange(of: code) { _, v in code = String(v.filter(\.isNumber).prefix(6)) }
                            Button(cooldown > 0 ? "\(cooldown) 秒后重发" : "获取验证码") {
                                Task { await perform(sendCode: true) }
                            }.buttonStyle(.borderless).disabled(!validPhone || cooldown > 0 || !canProceed)
                        }
                    } else {
                        TextField("账号", text: $username).textContentType(.username)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("密码", text: $password).textContentType(registering ? .newPassword : .password)
                        if registering {
                            SecureField("再次输入密码", text: $confirmation).textContentType(.newPassword)
                        }
                    }
                } footer: {
                    if registering {
                        if store.account?.passwordRegistration != true {
                            Text("当前服务器尚未开放账号注册，可先试用。")
                        } else {
                            let strong = password.count >= 8 && password.contains(where: \.isLetter) && password.contains(where: \.isNumber)
                            if !password.isEmpty {
                                Label(
                                    password.count < 8 ? "密码还需至少 \(8 - password.count) 位" : (strong ? "密码强度良好" : "已满足最低长度，建议组合字母与数字"),
                                    systemImage: password.count >= 8 ? "checkmark.circle.fill" : "info.circle"
                                )
                                .foregroundStyle(password.count >= 8 ? Color.wechatInk : Color.amber)
                            }
                            Text("账号以英文字母开头，限 4–24 位字母、数字或下划线。密码 8–128 位，注册后保留试用记录。")
                            if !confirmation.isEmpty && confirmation != password { Text("两次密码不一致").foregroundStyle(Color.alertRed) }
                        }
                    } else if mode == .sms {
                        Text("新手机号验证后自动注册并保留试用记录。登录已有账号不会合并试用记录。")
                    } else if store.state != nil {
                        Text("登录已有账号不会合并试用记录。")
                    }
                }

                if mode == .login {
                    NavigationLink("忘记密码？使用恢复码") { RecoveryView(issuing: false) }
                        .disabled(!canProceed)
                }
                Section {
                    if let error { Text(error).foregroundStyle(Color.alertRed).font(.footnote) }
                    Button {
                        Task { await perform() }
                    } label: {
                        Group {
                            if busy { ProgressView().tint(.white) }
                            else { Text(registering ? "注册并登录" : "登录").bold() }
                        }.frame(maxWidth: .infinity).padding(.vertical, 14)
                            .foregroundStyle(.white).background(Color.wechat, in: RoundedRectangle(cornerRadius: 13))
                    }
                    .disabled(!valid || !canProceed).opacity(valid && canProceed ? 1 : 0.45)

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
                    ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() }.disabled(busy) }
                }
            }
            .task(id: cooldown) {
                guard cooldown > 0 else { return }
                do { try await Task.sleep(for: .seconds(1)); cooldown -= 1 } catch {}
            }
        }
    }

    private func perform(trial: Bool = false, sendCode: Bool = false) async {
        guard !busy, canProceed else { return }
        busy = true
        error = nil
        defer { busy = false }
        if !accepted {
            await store.acceptPrivacy()
            guard accepted, store.state != nil else { error = store.error ?? "请重试"; return }
        }
        if trial { onTrial?(); return }
        do {
            if sendCode {
                let result: SmsSendResult = try await store.api.request("/auth/sms/send", body: ["phone": phone])
                cooldown = result.cooldown ?? 60
                code = result.devCode ?? ""
                return
            }
            guard valid else { return }
            let path = mode == .sms ? "/auth/sms/login" : (registering ? "/auth/password/register" : "/auth/password/login")
            let body = mode == .sms ? ["phone": phone, "code": code] : ["username": username, "password": password]
            let result: LoginResult = try await store.api.request(path, body: body)
            await store.signIn(token: result.token)
            if onTrial == nil { dismiss() }
        } catch { self.error = error.localizedDescription }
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
                    } footer: { Text("仅显示一次。请保存到密码管理器，切勿发给他人。修改密码、重新生成或使用后失效。") }
                } else {
                    Text("密码已重置，所有设备需要重新登录。请返回登录页。")
                }
            } else {
                Section {
                    if !issuing {
                        TextField("账号", text: $username).textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("一次性恢复码", text: $code)
                    }
                    SecureField(issuing ? "当前密码" : "新密码（8–128 位）", text: $password)
                    if !issuing { SecureField("确认新密码", text: $repeatPassword) }
                } footer: {
                    Text(issuing ? "生成后旧恢复码立即失效。请妥善保管，持有码的人可以重置密码。" : "需要此前在账号安全中生成的恢复码。")
                }
                AsyncButton {
                    if issuing {
                        let result: Issued = try await store.call("/auth/password/recovery-code", body: ["password":password], as: Issued.self)
                        code = result.code
                    } else {
                        if store.account?.privacyAccepted != true {
                            await store.acceptPrivacy()
                            guard store.account?.privacyAccepted == true else { return }
                        }
                        let _: Ignored = try await store.call("/auth/password/recover", body: ["username":username,"password":password,"code":code], as: Ignored.self)
                        code = ""
                    }
                    password = ""
                    repeatPassword = ""
                    finished = true
                } label: { Text(issuing ? "生成恢复码" : "重置密码并退出所有设备") }
                    .disabled(password.isEmpty || (!issuing && (code.isEmpty || username.isEmpty || password != repeatPassword)))
            }
        }.navigationTitle(issuing ? "一次性恢复码" : "重置密码")
    }
}
