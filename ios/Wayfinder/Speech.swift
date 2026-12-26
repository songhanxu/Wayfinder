import AVFoundation
import Speech
import SwiftUI

/// 录音 + 识别，全部在自己的串行队列上完成，主线程只收结果。
/// 每次录音新建一个 AVAudioEngine：复用的引擎在音频会话切换后会拿到过期的输入格式，
/// installTap 时会直接崩溃（"format.sampleRate == hwFormat.sampleRate"）。
private final class SpeechSession: @unchecked Sendable {
    private let queue = DispatchQueue(label: "lushu.speech", qos: .userInteractive)
    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var observer: NSObjectProtocol?

    private var recordingID: UUID?
    private var active = false
    private var interruption: NSObjectProtocol?
    private var retry: DispatchWorkItem?

    func start(
        onText: @escaping @Sendable (String, Bool) -> Void,
        onLevel: @escaping @Sendable (Float) -> Void,
        onFail: @escaping @Sendable (String) -> Void
    ) {
        queue.async { [self] in
            activate(canRetry: true, onText: onText, onLevel: onLevel, onFail: onFail)
        }
    }

    private func activate(
        canRetry: Bool,
        onText: @escaping @Sendable (String, Bool) -> Void,
        onLevel: @escaping @Sendable (Float) -> Void,
        onFail: @escaping @Sendable (String) -> Void
    ) {
        stopEngine()
        task?.cancel()
        task = nil
        let recognizer = SFSpeechRecognizer(locale: Locale(identifier: AppLanguage.currentSpeechLocale))
        guard let recognizer, recognizer.isAvailable else {
            onFail(L("语音识别暂时不可用，可以轻点输入框打字", "Speech recognition is unavailable. Tap to type instead."))
            return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
            try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
            do {
                try session.setActive(true)
                active = true
            } catch {
                // 播报或其他音频刚停止时，给系统一次释放通道的时间。
                guard canRetry else { throw error }
                let work = DispatchWorkItem { [weak self] in
                    self?.activate(canRetry: false, onText: onText, onLevel: onLevel, onFail: onFail)
                }
                retry = work
                queue.asyncAfter(deadline: .now() + .milliseconds(180), execute: work)
                return
            }
            let engine = AVAudioEngine()
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else {
                stopEngine()
                onFail(L("没有找到可用的麦克风", "No available microphone found"))
                return
            }
            let req = SFSpeechAudioBufferRecognitionRequest()
            req.shouldReportPartialResults = true
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buf, _ in
                req.append(buf)
                onLevel(Self.level(of: buf))
            }
            self.engine = engine
            self.request = req
            engine.prepare()
            try engine.start()
            let id = UUID()
            recordingID = id
            let interrupt: @Sendable () -> Void = { [weak self] in
                guard let self else { return }
                self.queue.async {
                    guard self.recordingID == id else { return }
                    self.stopEngine()
                    self.task?.cancel()
                    self.task = nil
                    self.request = nil
                    onFail(L("录音被打断，请重新按住说话", "Recording interrupted. Press and hold to try again."))
                }
            }
            observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { _ in interrupt() }
            interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: nil) { note in
                if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue { interrupt() }
            }
            task = recognizer.recognitionTask(with: req) { result, err in
                if let result { onText(result.bestTranscription.formattedString, result.isFinal) }
                if err != nil && result == nil { onText("", true) }
            }
        } catch {
            stopEngine()
            request = nil
            onFail(L("录音暂时不可用，请结束通话或其他录音后重试（\((error as NSError).code)）", "Recording unavailable. End other calls or recordings and retry (\((error as NSError).code))."))
        }
    }

    /// 松手发送：停止收音，等识别器给出最终结果
    func finish() {
        queue.async { [self] in
            stopEngine()
            request?.endAudio()
        }
    }

    /// 取消：停止收音并丢弃识别，释放音频会话
    func cancel() {
        queue.async { [self] in
            stopEngine()
            task?.cancel()
            task = nil
            request = nil
        }
    }

    private func stopEngine() {
        recordingID = nil
        retry?.cancel()
        retry = nil
        if let observer { NotificationCenter.default.removeObserver(observer) }
        if let interruption { NotificationCenter.default.removeObserver(interruption) }
        observer = nil
        interruption = nil
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            self.engine = nil
        }
        if active {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            active = false
        }
    }

    private static func level(of buf: AVAudioPCMBuffer) -> Float {
        guard let data = buf.floatChannelData?[0], buf.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0 ..< Int(buf.frameLength) { sum += data[i] * data[i] }
        let rms = (sum / Float(buf.frameLength)).squareRoot()
        // 说话的 RMS 大约在 0.01–0.2，换成分贝后映射到 0...1
        let db = 20 * log10(max(rms, 0.000_01))
        return min(1, max(0, (db + 50) / 40))
    }
}

/// 声波用的音量，单独发布：只有声波视图订阅它，录音时不会让整个聊天页每秒重绘几十次
@MainActor
final class LevelMeter: ObservableObject {
    @Published private(set) var levels: [Float] = Array(repeating: 0, count: 28)
    func push(_ l: Float) {
        levels.removeFirst()
        levels.append(l)
    }
    func reset() { levels = Array(repeating: 0, count: levels.count) }
}

/// 中文语音识别，配合“按住说话”：按下调用 begin，松手调用 end(send:)
@MainActor
final class SpeechRecognizer: ObservableObject {
    private(set) var listening = false
    private(set) var transcript = ""
    let meter = LevelMeter()
    @Published var error: String?

    private let session = SpeechSession()
    /// 松手发送时，等识别器给出最终结果再交出去
    private var deliver: ((String) -> Void)?
    private var generation = 0
    private var finalReceived = false

    static var authorized: Bool {
        SFSpeechRecognizer.authorizationStatus() == .authorized && AVAudioApplication.shared.recordPermission == .granted
    }

    /// 第一次按住时申请权限（和微信一样，这一次只弹授权，不录音）
    private func requestPermissions() async {
        let speechOK = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) } }
        let micOK = await AVAudioApplication.requestRecordPermission()
        if !speechOK || !micOK { error = "需要麦克风和语音识别权限，请在“设置”中允许" }
    }

    /// 手指按下：立刻返回，录音和识别都在后台队列启动。返回 false 表示还没有权限
    @discardableResult
    func begin() -> Bool {
        guard !listening, deliver == nil else { return false }
        error = nil
        finalReceived = false
        transcript = ""
        guard Self.authorized else {
            let undecided = SFSpeechRecognizer.authorizationStatus() == .notDetermined || AVAudioApplication.shared.recordPermission == .undetermined
            if undecided { Task { await requestPermissions() } } else { error = "需要麦克风和语音识别权限，请在“设置”中允许" }
            return false
        }
        generation += 1
        let gen = generation
        deliver = nil
        Speaker.shared.stop()
        listening = true
        session.start(
            onText: { [weak self] text, isFinal in
                Task { @MainActor in
                    guard let self, gen == self.generation else { return }
                    if !text.isEmpty { self.transcript = text }
                    if isFinal {
                        self.finalReceived = true
                        if self.deliver != nil { self.flush() }
                        else { self.session.finish() }
                    }
                }
            },
            onLevel: { [weak self] level in
                Task { @MainActor in
                    guard let self, gen == self.generation, self.listening else { return }
                    self.meter.push(level)
                }
            },
            onFail: { [weak self] message in
                Task { @MainActor in
                    guard let self, gen == self.generation else { return }
                    self.error = message
                    self.reset()
                }
            }
        )
        meter.reset()
        return true
    }

    /// 松手。send 为 true 时把识别出的文字交给 onText；为 false 时直接丢弃
    func end(send: Bool, onText: @escaping (String) -> Void) {
        guard listening else { return }
        guard send else {
            session.cancel()
            reset()
            return
        }
        listening = false
        deliver = onText
        session.finish()
        if finalReceived { flush(); return }
        // 识别器通常很快给出最终结果；超时就用已经识别出的文字
        let gen = generation
        Task {
            try? await Task.sleep(for: .milliseconds(1200))
            if gen == generation { flush() }
        }
    }

    private func flush() {
        guard let onText = deliver else { return }
        deliver = nil
        let text = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        session.cancel()
        reset()
        if text.isEmpty { error = L("没听清，再说一次吧", "Didn't catch that. Please try again.") } else { onText(text) }
    }

    func cancel() {
        guard listening || deliver != nil else { return }
        session.cancel()
        reset()
    }

    private func reset() {
        generation += 1
        deliver = nil
        listening = false
        transcript = ""
    }
}

/// 朗读 AI 回复
final class Speaker {
    static let shared = Speaker()
    private let synth = AVSpeechSynthesizer()
    func stop() { synth.stopSpeaking(at: .immediate) }
    func say(_ text: String) {
        synth.stopSpeaking(at: .immediate)
        let u = AVSpeechUtterance(string: text)
        u.voice = AVSpeechSynthesisVoice(language: AppLanguage.currentSpeechLocale)
        synth.speak(u)
    }
}
