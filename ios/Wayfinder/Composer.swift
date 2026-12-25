import SwiftUI

/// 聊天输入栏：悬浮的胶囊，不再是一整条灰色底栏
/// - 轻点：展开键盘打字
/// - 按住：说话，松手自动转文字并发送；按住时上滑取消
struct ChatComposer: View {
    var placeholder: String
    @Binding var input: String
    var busy: Bool = false
    /// 为 nil 时不提供语音，只能打字
    var speech: SpeechRecognizer?
    var onSend: (String) -> Void

    @FocusState private var focused: Bool
    @State private var typing = false

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if typing || speech == nil { textBar } else if let speech { VoiceBar(speech: speech, busy: busy, placeholder: placeholder, onTap: startTyping, onText: onSend) }
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 6)
        .background(alignment: .top) {
            // 让聊天内容在输入栏后面渐隐，而不是被一条硬边截断
            LinearGradient(colors: [Color.chatBg.opacity(0), Color.chatBg], startPoint: .top, endPoint: .center)
                .padding(.top, -24)
                .ignoresSafeArea(edges: .bottom)
                .allowsHitTesting(false)
        }
        .onChange(of: focused) { _, f in
            if !f && input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { withAnimation(.snappy) { typing = false } }
        }
        .animation(.snappy, value: typing)
    }

    private var canSend: Bool { !busy && !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var textBar: some View {
        HStack(alignment: .bottom, spacing: 6) {
            TextField(placeholder, text: $input, axis: .vertical)
                .lineLimit(1 ... 5)
                .focused($focused)
                .submitLabel(.send)
                .onSubmit(send)
                .padding(.leading, 18)
                .padding(.vertical, 12)
            if canSend {
                Button(action: send) {
                    Image(systemName: "arrow.up").font(.body.weight(.bold)).foregroundStyle(.white)
                        .frame(width: 34, height: 34).background(Color.wechat, in: Circle())
                }
                .accessibilityLabel("发送")
                .padding(5)
                .transition(.scale.combined(with: .opacity))
            } else if speech != nil {
                Button {
                    focused = false
                    withAnimation(.snappy) { typing = false }
                } label: {
                    Image(systemName: "waveform").font(.body.weight(.semibold)).foregroundStyle(.secondary).frame(width: 34, height: 34)
                }
                .accessibilityLabel("切换到按住说话")
                .padding(5)
            } else {
                Color.clear.frame(width: 8, height: 44)
            }
        }
        .capsule()
        .animation(.snappy(duration: 0.2), value: canSend)
    }

    private func startTyping() {
        withAnimation(.snappy) { typing = true }
        focused = true
    }

    private func send() {
        guard canSend else { return }
        onSend(input)
    }
}

/// 未打字时的胶囊：整条都是“按住说话”，轻点切到打字
private struct VoiceBar: View {
    @ObservedObject var speech: SpeechRecognizer
    @Environment(\.scenePhase) private var phase
    @State private var pendingPress: Task<Void, Never>?
    let busy: Bool
    var placeholder: String
    var onTap: () -> Void
    var onText: (String) -> Void

    @State private var pressStart: Date?
    @State private var recording = false
    @State private var cancelling = false

    /// 上滑超过这个距离就算取消
    private let cancelDistance: CGFloat = 70
    /// 只有长按才申请权限和启动麦克风。
    private let tapThreshold: TimeInterval = 0.15

    @State private var impact = UIImpactFeedbackGenerator(style: .medium)
    /// 越过取消线用重的一下，滑回来用轻的一下
    @State private var heavy = UIImpactFeedbackGenerator(style: .heavy)
    @State private var light = UIImpactFeedbackGenerator(style: .light)
    @State private var notice = UINotificationFeedbackGenerator()

    var body: some View {
        ZStack {
            MeterWave(meter: speech.meter).padding(.horizontal, 28).opacity(recording ? 1 : 0)
            HStack(spacing: 8) {
                Image(systemName: "mic.fill").foregroundStyle(Color.wechatInk)
                Text("按住 说话").font(.body.weight(.medium))
            }
            .opacity(recording ? 0 : 1)
            HStack {
                Spacer(minLength: 0)
                Image(systemName: "keyboard").font(.subheadline).foregroundStyle(.tertiary).padding(.trailing, 18)
            }
            .opacity(recording ? 0 : 1)
        }
        .frame(maxWidth: .infinity, minHeight: 48)
        // 玻璃底一直在，录音时只是在上面盖一层纯色，避免切换材质时重建视图造成卡顿
        .background(Capsule().fill(cancelling ? Color.alertRed : Color.wechat).opacity(recording ? 1 : 0))
        .capsule()
        .overlay(alignment: .top) {
            if recording {
                ReleaseHint(cancelling: cancelling)
                    .offset(y: -46)
                    .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity).combined(with: .scale(scale: 0.8, anchor: .bottom)), removal: .opacity))
            }
        }
        // 用 UIKit 的手势接收按压：手指落下立即回调，不受 SwiftUI 手势仲裁的延迟影响
        .overlay {
            PressSurface(
                began: pressBegan,
                moved: pressMoved,
                ended: pressEnded
            )
        }
        .animation(.easeOut(duration: 0.12), value: recording)
        .animation(.easeOut(duration: 0.12), value: cancelling)
        .onAppear {
            impact.prepare()
        }
        .onDisappear { cancelPress() }
        .onChange(of: phase) { _, value in if value != .active { cancelPress() } }
        .onChange(of: busy) { _, value in if value { cancelPress() } }
        .onChange(of: speech.error) { _, value in if value != nil { cancelPress() } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(placeholder)
        .accessibilityHint("轻点打字，按住说话，松开发送，上滑取消")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onTap() }
    }

    private func cancelPress() {
        pendingPress?.cancel()
        pendingPress = nil
        pressStart = nil
        recording = false
        cancelling = false
        speech.cancel()
    }

    private func pressBegan() {
        guard pressStart == nil else { return }
        pressStart = Date()
        guard !busy, phase == .active else { return }
        pendingPress = Task { @MainActor in
            do { try await Task.sleep(for: .seconds(tapThreshold)) } catch { return }
            guard !Task.isCancelled, pressStart != nil, speech.begin() else { return }
            recording = true
            impact.impactOccurred()
            heavy.prepare()
            light.prepare()
            notice.prepare()
        }
    }

    private func pressMoved(_ dy: CGFloat) {
        guard pressStart != nil else { return }
        let c = dy < -cancelDistance
        if c != cancelling {
            cancelling = c
            if c { heavy.impactOccurred() } else { light.impactOccurred(intensity: 0.8) }
            heavy.prepare()
            light.prepare()
        }
    }

    private func pressEnded(_ moved: Bool, _ cancelledBySystem: Bool) {
        guard let start = pressStart else { return }
        pendingPress?.cancel()
        pendingPress = nil
        let held = Date().timeIntervalSince(start)
        pressStart = nil
        if cancelledBySystem || busy && recording {
            speech.end(send: false) { _ in }
        } else if !recording && held < tapThreshold && !moved {
            speech.error = nil
            onTap()
        } else if recording {
            if cancelling {
                notice.notificationOccurred(.warning)
                speech.end(send: false) { _ in }
            } else {
                impact.impactOccurred(intensity: 0.6)
                speech.end(send: true, onText: onText)
            }
        }
        recording = false
        cancelling = false
    }
}

/// 只订阅音量的声波，录音时只有它在重绘
private struct MeterWave: View {
    @ObservedObject var meter: LevelMeter
    var body: some View { Waveform(levels: meter.levels, color: .white) }
}

/// 透明的 UIKit 触摸层：按下立即回调 began；moved 给出相对按下点的纵向位移；
/// ended(是否移动过, 是否被系统打断)
private struct PressSurface: UIViewRepresentable {
    var began: () -> Void
    var moved: (CGFloat) -> Void
    var ended: (Bool, Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UIView {
        let v = UIView()
        v.backgroundColor = .clear
        let g = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handle(_:)))
        g.minimumPressDuration = 0
        g.allowableMovement = .greatestFiniteMagnitude
        g.cancelsTouchesInView = false
        g.delaysTouchesBegan = false
        v.addGestureRecognizer(g)
        return v
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        context.coordinator.parent = self
    }

    final class Coordinator: NSObject {
        var parent: PressSurface?
        private var origin: CGPoint = .zero
        private var moved = false

        @objc func handle(_ g: UILongPressGestureRecognizer) {
            guard let parent, let view = g.view else { return }
            let p = g.location(in: view)
            switch g.state {
            case .began:
                origin = p
                moved = false
                parent.began()
            case .changed:
                if abs(p.x - origin.x) > 10 || abs(p.y - origin.y) > 10 { moved = true }
                parent.moved(p.y - origin.y)
            case .ended:
                parent.ended(moved, false)
            case .cancelled, .failed:
                parent.ended(moved, true)
            default:
                break
            }
        }
    }
}

/// 输入栏上方的提示：上滑箭头不停往上跳；越过取消线后变成红色
private struct ReleaseHint: View {
    var cancelling: Bool

    var body: some View {
        HStack(spacing: 6) {
            if cancelling {
                Image(systemName: "xmark.circle.fill")
                    .transition(.scale.combined(with: .opacity))
            } else {
                PhaseAnimator([0.0, 1.0]) { p in
                    VStack(spacing: -5) {
                        Image(systemName: "chevron.up").opacity(0.35 + 0.65 * p)
                        Image(systemName: "chevron.up").opacity(1 - 0.65 * p)
                    }
                    .font(.caption2.weight(.heavy))
                    .offset(y: -3 * p)
                } animation: { _ in .easeInOut(duration: 0.55) }
                .transition(.scale.combined(with: .opacity))
            }
            Text(cancelling ? "松开手指，取消发送" : "松开发送，上滑取消")
                .font(.footnote.weight(.semibold))
                .contentTransition(.opacity)
        }
        .foregroundStyle(cancelling ? .white : Color.wechatInk)
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Capsule().fill(cancelling ? Color.alertRed : Color.chatCard))
        .shadow(color: .black.opacity(0.1), radius: 8, y: 2)
        .scaleEffect(cancelling ? 1.08 : 1)
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: cancelling)
        .fixedSize()
    }
}

/// 跟随音量跳动的声波
private struct Waveform: View {
    var levels: [Float]
    var color: Color

    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(levels.enumerated()), id: \.offset) { _, l in
                Capsule().fill(color).frame(width: 3, height: 4 + CGFloat(l) * 22)
            }
        }
        .frame(height: 30)
        .animation(.linear(duration: 0.08), value: levels)
    }
}

private extension View {
    /// 悬浮胶囊：iOS 26 用 Liquid Glass，与系统 Tab 栏一致；更早的系统用白底加轻阴影
    @ViewBuilder
    func capsule() -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular, in: Capsule())
        } else {
            self.background(Capsule().fill(Color.chatCard))
                .overlay(Capsule().strokeBorder(Color.primary.opacity(0.06)))
                .shadow(color: .black.opacity(0.08), radius: 10, y: 3)
        }
    }
}

extension View {
    /// 点击键盘以外的地方收起键盘（不影响按钮等原有点击）
    func dismissKeyboardOnTap() -> some View {
        simultaneousGesture(TapGesture().onEnded {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        })
    }
}
