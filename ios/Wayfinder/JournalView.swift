import Charts
import SwiftUI

private var fallbackOpening: String {
    L("今天过得怎么样？可以随便说说，发生了什么、心情如何都行。", "How did today go? Feel free to share what happened or how you're feeling.")
}

// MARK: - 每日复盘（微信式对话）

struct ReviewView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    @StateObject private var speech = SpeechRecognizer()
    @State private var messages = [ChatMessage(role: "assistant", content: fallbackOpening)]
    @State private var opening: ReviewOpening?
    @State private var wrapUp: ReviewWrapUp?
    @State private var input = ""
    @State private var progress = ""
    @State private var thinking = false
    @State private var voiceOut = false
    @State private var draft: JournalDraft?
    @State private var error: String?
    @State private var adjustingGoal: Router.PlanAdjustRequest?
    @State private var previewId: String?
    @State private var notes: [String: String] = [:]
    @State private var moods: [String: Int] = [:]
    private var ruleMood: Int {
        get { moods[activeDate] ?? 3 }
        nonmutating set { moods[activeDate] = newValue }
    }
    private var ruleNote: String {
        get { notes[activeDate] ?? "" }
        nonmutating set { notes[activeDate] = newValue }
    }
    @State private var quickMode = false
    @State private var enablingAI = false
    @State private var selectedDate = ""
    @State private var confirmClearChat = false

    private var activeDate: String { selectedDate.isEmpty ? store.today : selectedDate }
    private var userTurns: Int { messages.filter { $0.role == "user" }.count }
    private var cloudAIEnabled: Bool { store.account?.canChat == true && !quickMode }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView(.vertical) {
                    LazyVStack(spacing: 14) {
                        if store.demo {
                            HStack(spacing: 8) {
                                Image(systemName: "eyes").foregroundStyle(Color.amber)
                                Text("当前正在浏览示例数据，操作不会影响你的真实记录").font(.footnote).foregroundStyle(.secondary)
                                Spacer()
                            }
                            .padding(10)
                            .background(Color.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                        }
                        if let o = opening, !o.tasks.isEmpty || !o.habits.isEmpty { checklist(o) }
                        if let w = wrapUp {
                            VStack(alignment: .leading, spacing: 8) {
                                Label("当日的小结", systemImage: "sparkles").font(.caption).foregroundStyle(.secondary)
                                ReviewMarkdown(w.text)
                                if let l = w.lighten {
                                    HStack {
                                        AsyncButton {
                                            let r = try await store.act("/review/lighten", body: ["taskIds": l.moveTaskIds], as: [String: Int].self)
                                            wrapUp?.lighten = nil
                                            wrapUp?.text = (w.text.components(separatedBy: "要不要").first ?? w.text) + "已把其余 \(r["moved"] ?? 0) 项挪到周末。"
                                        } label: { Text("好，挪到周末") }
                                            .buttonStyle(.borderedProminent).controlSize(.small)
                                        Button("保持不变") { wrapUp?.lighten = nil }.buttonStyle(.bordered).controlSize(.small)
                                    }
                                }
                            }
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.chatCard, in: RoundedRectangle(cornerRadius: 10))
                        }
                        if cloudAIEnabled || (userTurns > 0 && !quickMode) {
                            ForEach(Array(messages.enumerated()), id: \.offset) { i, m in Bubble(message: m).id(i) }
                            if thinking { Bubble(message: ChatMessage(role: "assistant", content: progress.isEmpty ? "…" : progress)).opacity(0.8) }
                            if let id = previewId {
                                HStack {
                                    Button("确认调整") { decide(id, accept: true) }
                                        .buttonStyle(.borderedProminent)
                                    Button("取消") { decide(id, accept: false) }
                                        .buttonStyle(.bordered)
                                }
                                .disabled(thinking)
                            } else if adjustingGoal == nil && userTurns >= 1 && !thinking {
                                AsyncButton {
                                    let date = activeDate
                                    let result = try await store.call("/journal/extract", body: Payload(messages: messages, date: date), as: JournalDraft.self)
                                    guard date == activeDate, adjustingGoal == nil else { return }
                                    draft = result
                                } label: { Label("整理成日记", systemImage: "sparkles") }
                                    .buttonStyle(.borderedProminent)
                                    .tint(userTurns >= 3 ? .wechat : .gray)
                                    .controlSize(.small)
                            }
                        }
                        if !cloudAIEnabled {
                            ruleReviewCard
                        }
                        if let error = error ?? speech.error {
                            HStack(spacing: 10) {
                                Text(error).font(.footnote).foregroundStyle(Color.alertRed)
                                if self.error != nil, let lastUser = messages.last, lastUser.role == "user", !thinking {
                                    Button("快速记录") {
                                        ruleNote = lastUser.content
                                        quickMode = true
                                        self.error = nil
                                    }
                                    Button("重试") { send(lastUser.content) }
                                        .font(.footnote.weight(.semibold))
                                        .buttonStyle(.bordered)
                                        .controlSize(.mini)
                                }
                            }
                        }
                        Color.clear.frame(maxWidth: .infinity).frame(height: 1).id("end")
                    }
                    .padding()
                    .containerRelativeFrame(.horizontal)
                }
                .scrollDismissesKeyboard(.interactively)
                .dismissKeyboardOnTap()
                .onChange(of: progress) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
                .onChange(of: messages.count) { _, _ in withAnimation { proxy.scrollTo("end", anchor: .bottom) } }
            }
            .background(Color.chatBg)
            .safeAreaInset(edge: .bottom) {
                if cloudAIEnabled { composer }
            }
            .navigationTitle(activeDate == store.today ? L("路书", "Wayfinder") : L("补写 · \(DateUtil.label(activeDate))", "Backfill · \(DateUtil.label(activeDate))"))
            .safeAreaInset(edge: .top) {
                Text("AI 生成与规则建议仅供参考").font(.caption2).foregroundStyle(.secondary).padding(.vertical, 3)
                    .frame(maxWidth: .infinity).background(Color.chatBg)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    NavigationLink { JournalView() } label: { Label("历史与趋势", systemImage: "clock.arrow.circlepath") }
                    Menu {
                        if store.account?.canChat == true && adjustingGoal == nil {
                            Button(quickMode ? "返回对话" : "快速记录") { quickMode.toggle() }
                        }
                        Section("复盘日期") {
                            ForEach([0, -1, -2, -3], id: \.self) { offset in
                                let d = DateUtil.add(store.today, days: offset)
                                Button {
                                    switchDate(d)
                                } label: {
                                    HStack {
                                        Text("\(DateUtil.relative(d, to: store.today))（\(DateUtil.label(d))）")
                                        if activeDate == d { Image(systemName: "checkmark") }
                                    }
                                }
                            }
                        }
                        Section {
                            Button {
                                voiceOut.toggle()
                                if !voiceOut { Speaker.shared.stop() }
                            } label: {
                                Label(voiceOut ? "关闭语音朗读" : "开启语音朗读", systemImage: voiceOut ? "speaker.slash" : "speaker.wave.2.fill")
                            }
                            if userTurns > 0 {
                                Button(role: .destructive) {
                                    confirmClearChat = true
                                } label: {
                                    Label("清空当日对话", systemImage: "trash")
                                }
                            }
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel("更多操作")
                }
            }
            .confirmationDialog("清空 \(DateUtil.label(activeDate)) 的未归档对话记录？", isPresented: $confirmClearChat, titleVisibility: .visible) {
                Button("清空对话", role: .destructive) {
                    Task {
                        let day = activeDate
                        let scope = adjustingGoal?.goalId
                        let suffix = scope.map { "&goalId=" + $0 } ?? ""
                        do { _ = try await store.api.request("/journal/draft?date=\(day)\(suffix)", method: "DELETE", as: [String: String].self) }
                        catch { self.error = error.localizedDescription; return }
                        guard day == activeDate, scope == adjustingGoal?.goalId else { return }
                        messages = [ChatMessage(role: "assistant", content: opening?.greeting ?? fallbackOpening)]
                        previewId = nil
                        error = nil
                    }
                }
            }
            .sheet(item: Binding(get: { draft.map { DraftBox(draft: $0) } }, set: { if $0 == nil { draft = nil } })) { box in
                DraftSheet(draft: box.draft) { w in
                    draft = nil
                    ruleNote = ""
                    ruleMood = 3
                    wrapUp = w
                    Task {
                        await store.refresh()
                        await loadOpening()
                    }
                }
            }
            .task {
                await loadOpening()
                consumePlanAdjustRequest()
            }
            .onChange(of: router.planAdjustRequest) { _, _ in consumePlanAdjustRequest() }
            .onChange(of: store.today) { _, _ in
                draft = nil
                wrapUp = nil
                progress = ""
                adjustingGoal = nil
                previewId = nil
                opening = nil
                messages = [ChatMessage(role: "assistant", content: fallbackOpening)]
                Task { await loadOpening() }
            }
            .onChange(of: store.account?.userId) { _, _ in
                notes = [:]
                moods = [:]
                input = ""
                progress = ""
                draft = nil
                wrapUp = nil
                adjustingGoal = nil
                previewId = nil
                opening = nil
                messages = [ChatMessage(role: "assistant", content: fallbackOpening)]
                Task { await loadOpening() }
            }
        }
    }

    private func switchDate(_ date: String) {
        adjustingGoal = nil
        input = ""
        selectedDate = date == store.today ? "" : date
        draft = nil
        wrapUp = nil
        progress = ""
        previewId = nil
        error = nil
        opening = nil
        messages = [ChatMessage(role: "assistant", content: fallbackOpening)]
        Task { await loadOpening() }
    }

    /// 成长 → 复盘：根据选定日期的任务、习惯和落后情况生成开场和当日清单，并恢复当天的云端聊天记录
    private func loadOpening() async {
        let date = activeDate
        let user = store.account?.userId
        let scope = adjustingGoal?.goalId
        let suffix = scope.map { "&goalId=" + $0 } ?? ""
        guard let o = try? await store.api.request("/review/opening?date=\(date)\(suffix)", as: ReviewOpening.self),
              date == activeDate, scope == adjustingGoal?.goalId, user == store.account?.userId else { return }
        opening = o
        if let saved = o.messages, !saved.isEmpty {
            if messages.count <= 1 { messages = saved }
        } else if scope == nil, messages.count == 1, messages[0].role == "assistant" {
            messages = [ChatMessage(role: "assistant", content: o.greeting)]
        }
    }

    private func checklist(_ o: ReviewOpening) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("当日清单 · 可以直接点，也可以在聊天里说").font(.caption).foregroundStyle(.secondary)
            ForEach(o.tasks) { t in
                HStack(spacing: 10) {
                    AsyncButton {
                        try await store.act("/goals/\(t.goalId)/tasks/\(t.id)", method: "PATCH", body: ["date": activeDate, "status": t.status == .done ? "todo" : "done"])
                        await loadOpening()
                    } label: { CheckCircle(status: t.status) }
                        .buttonStyle(.plain)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(t.title).strikethrough(t.status == .done)
                        Text("\(t.due < activeDate ? "逾期" : DateUtil.label(t.due)) · \(t.goalTitle)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            }
            ForEach(o.habits) { h in
                let next: JSONValue = h.done == nil ? .b(true) : h.done! ? .b(false) : .null
                HStack(spacing: 10) {
                    AsyncButton {
                        try await store.act("/habits/\(h.id)/log", body: ["date": .s(activeDate), "done": next] as [String: JSONValue])
                        await loadOpening()
                    } label: {
                        Image(systemName: h.done == nil ? "circle" : h.done! ? "checkmark.circle.fill" : "xmark.circle.fill")
                            .font(.title2)
                            .foregroundStyle(h.done == nil ? Color(.systemGray3) : h.done! ? Color.wechat : Color.alertRed)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(h.title)：\(h.done == nil ? "未记录" : h.done! ? "做到了" : "没做到")，点击切换")
                    VStack(alignment: .leading, spacing: 1) {
                        Text(h.title)
                        Text("习惯").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.chatCard, in: RoundedRectangle(cornerRadius: 10))
    }

    private var ruleReviewCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("基础复盘（规则模式）").font(.headline)
                Text("勾选清单、记录进展和心情，确认后追加到当日复盘。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("当日的心情").font(.caption).foregroundStyle(.secondary)
                HStack(spacing: 6) {
                    ForEach(1 ... 5, id: \.self) { m in
                        Button { ruleMood = m } label: {
                            Text(Labels.mood[m])
                                .font(.caption2.weight(ruleMood == m ? .semibold : .regular))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 6)
                                .frame(maxWidth: .infinity)
                                .background(ruleMood == m ? Color.wechat.opacity(0.18) : Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 8))
                                .foregroundStyle(ruleMood == m ? Color.wechatInk : .primary)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("当天发生了什么 / 哪些任务卡住了 / 明天的打算").font(.caption).foregroundStyle(.secondary)
                TextField("写几句当日的记录…", text: Binding(get: { ruleNote }, set: { ruleNote = $0 }), axis: .vertical)
                    .lineLimit(3 ... 6)
                    .padding(10)
                    .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
            }

            AsyncButton {
                let text = ruleNote.trimmingCharacters(in: .whitespacesAndNewlines)
                let content = "当天心情\(Labels.mood[ruleMood])。\(text)"
                let day = activeDate, mood = ruleMood
                var extracted = try await store.call("/journal/extract", body: Payload(messages: [ChatMessage(role: "user", content: content)], date: activeDate, rulesOnly: true), as: JournalDraft.self)
                guard day == activeDate else { return }
                extracted.mood = mood
                extracted.moodLabel = Labels.mood[mood]
                draft = extracted
            } label: {
                Label("整理复盘 · 确认后追加", systemImage: "checkmark.circle.fill")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.wechat)
            .disabled(ruleNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

            if store.account?.aiAvailable == true {
                Divider()
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("想用语音或对话复盘？").font(.subheadline.weight(.medium))
                        Text("开启云端 AI 后可自由聊天、对话调整计划。").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button {
                        enablingAI = true
                        Task {
                            do {
                                try await store.setCloudAI(true)
                                error = nil
                            } catch {
                                self.error = error.localizedDescription
                            }
                            enablingAI = false
                        }
                    } label: {
                        if enablingAI { ProgressView() } else { Text("开启 AI").font(.footnote.weight(.semibold)) }
                    }
                    .buttonStyle(.bordered)
                    .disabled(enablingAI)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.chatCard, in: RoundedRectangle(cornerRadius: 12))
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if let title = adjustingGoal?.goalTitle {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Image(systemName: "slider.horizontal.3").font(.caption).foregroundStyle(Color.wechatInk)
                        Text("正在调整「\(title)」").font(.caption.weight(.medium)).foregroundStyle(.secondary).lineLimit(1)
                        Spacer()
                        Button { switchDate(activeDate) } label: {
                            Image(systemName: "xmark.circle.fill").font(.caption).foregroundStyle(.tertiary)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 16)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(planQuickPrompts, id: \.self) { prompt in
                                Button {
                                    send(prompt)
                                } label: {
                                    Text(prompt)
                                        .font(.caption)
                                        .foregroundStyle(.primary)
                                        .padding(.horizontal, 11)
                                        .padding(.vertical, 6)
                                        .background(Color.chatCard, in: Capsule())
                                }
                                .buttonStyle(.plain)
                                .disabled(thinking)
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                }
                .padding(.top, 6)
            }
            ChatComposer(placeholder: adjustingGoal != nil ? "告诉我你想怎么调整计划…" : "说说今天…", input: $input, busy: thinking, speech: speech) {
                send($0)
            }
        }
    }

    private var planQuickPrompts: [String] {
        if AppLanguage.currentIsEnglish {
            return [
                "This week is packed—shift tasks back by 2 days",
                "Break down the hardest task into smaller steps",
                "Adjust my weekly available hours",
                "Help me trim low-priority tasks",
            ]
        }
        return [
            "这周任务有点紧，帮我往后顺延两天",
            "把难度高的任务拆小一点",
            "想调整每周投入时间",
            "帮我看看哪些任务可以精简",
        ]
    }

    private func consumePlanAdjustRequest() {
        guard let req = router.planAdjustRequest else { return }
        router.planAdjustRequest = nil
        selectedDate = ""
        quickMode = false
        draft = nil
        input = ""
        wrapUp = nil
        error = nil
        adjustingGoal = req
        previewId = nil
        let prompt = "好的，我们一起来调整「\(req.goalTitle)」的计划。你可以直接告诉我哪里不太合适——比如某几天没空想挪一下、任务太密想精简或拆小、或者想修改每周投入和截止日期。"
        messages = [ChatMessage(role: "assistant", content: prompt)]
        Task { await loadOpening() }
    }

    private struct Decision: Encodable {
        let previewId: String
        let accept: Bool
    }

    private func decide(_ id: String, accept: Bool) {
        guard !thinking else { return }
        thinking = true
        error = nil
        Task {
            defer { thinking = false }
            do {
                let result = try await store.act("/plan/decision", body: Decision(previewId: id, accept: accept), as: [String:String].self)
                guard previewId == id else { return }
                previewId = nil
                if let text = result["reply"] { messages.append(ChatMessage(role: "assistant", content: text)) }
                await loadOpening()
            } catch {
                if (error as? APIClient.ServerError)?.status == 409 { previewId = nil }
                self.error = error.localizedDescription
            }
        }
    }

    private func send(_ text: String) {
        let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty, !thinking else { return }
        let scope = adjustingGoal
        let account = store.account?.userId
        let day = activeDate
        previewId = nil
        speech.error = nil
        let retry = error != nil && messages.last?.role == "user" && messages.last?.content == content
        if !retry { messages.append(ChatMessage(role: "user", content: content)) }
        // 语音发送时保留输入框里没发出去的文字
        if text == input { input = "" }
        thinking = true
        error = nil
        Task {
            do {
                defer { progress = "" }
                let r = try await store.api.request("/journal/reply", body: Payload(messages: messages, date: day, goalId: scope?.goalId), as: [String: String].self) { value in
                    guard account == store.account?.userId, day == activeDate, scope == adjustingGoal else { return }
                    progress = value
                }
                guard account == store.account?.userId, day == activeDate, scope == adjustingGoal else {
                    thinking = false
                    return
                }
                previewId = r["previewId"]
                let reply = r["reply"]
                if let reply { messages.append(ChatMessage(role: "assistant", content: reply)) }
                error = r["error"]
                if r["created"] != nil {
                    await store.refresh()
                    await loadOpening()
                }
                if voiceOut, let reply { Speaker.shared.say(reply) }
            } catch {
                self.error = error.localizedDescription
            }
            thinking = false
        }
    }

    private struct Payload: Encodable {
        var messages: [ChatMessage]
        var date: String
        var goalId: String? = nil
        var rulesOnly: Bool? = nil
    }
}

private struct DraftBox: Identifiable {
    var draft: JournalDraft
    var id: String { draft.date + draft.summary }
}

struct Bubble: View {
    var message: ChatMessage
    var body: some View {
        let mine = message.role == "user"
        HStack(alignment: .top, spacing: 8) {
            if mine { Spacer(minLength: 48) } else { avatar(mine) }
            Group {
                if mine {
                    Text(verbatim: message.content)
                } else {
                    ReviewMarkdown(message.content)
                }
            }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(mine ? Color.bubbleGreen : Color.chatCard, in: RoundedRectangle(cornerRadius: 6))
                .foregroundStyle(mine ? Color.black : Color.primary)
                .textSelection(.enabled)
                .contextMenu {
                    Button { UIPasteboard.general.string = message.content } label: {
                        Label("复制", systemImage: "doc.on.doc")
                    }
                }
            if mine { avatar(mine) } else { Spacer(minLength: 48) }
        }
    }

    private func avatar(_ mine: Bool) -> some View {
        Image(systemName: mine ? "person.fill" : "location.north.fill")
            .font(.subheadline)
            .foregroundStyle(.white)
            .frame(width: 36, height: 36)
            .background(mine ? Color(.systemGray3) : Color.wechat, in: RoundedRectangle(cornerRadius: 6))
    }
}

struct DraftSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State var draft: JournalDraft
    var onSaved: (ReviewWrapUp?) -> Void
    @State private var keepUpdates: Set<String> = []
    @State private var keepHabits: Set<String> = []
    @State private var keepMem: Set<String> = []

    var body: some View {
        NavigationStack {
            Form {
                let done = draft.taskUpdates.filter { $0.status == .done }
                let skipped = draft.taskUpdates.filter { $0.status != .done }
                if !done.isEmpty {
                    Section {
                        ForEach(done, id: \.taskId) { u in
                            Toggle(isOn: Binding(get: { keepUpdates.contains(u.taskId) }, set: { if $0 { keepUpdates.insert(u.taskId) } else { keepUpdates.remove(u.taskId) } })) {
                                VStack(alignment: .leading) {
                                    Text("完成了「\(taskTitle(u))」")
                                    if !u.note.isEmpty { Text("“\(u.note)”").font(.footnote).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    } header: { Text("目标进展 · 同步到计划") } footer: { Text("这些是我从对话里理解到的，按会写到哪里分了组。可以修改，只有你确认后才会保存。") }
                }
                if let hs = draft.habitUpdates, !hs.isEmpty {
                    Section("习惯 · 同步到计划") {
                        ForEach(hs, id: \.habitId) { u in
                            Toggle(isOn: Binding(get: { keepHabits.contains(u.habitId) }, set: { if $0 { keepHabits.insert(u.habitId) } else { keepHabits.remove(u.habitId) } })) {
                                VStack(alignment: .leading) {
                                    Text("「\(habitTitle(u.habitId))」\(u.done ? "做到了" : "没做到")\(u.value.map { "（\($0)）" } ?? "")")
                                    if !u.note.isEmpty { Text("“\(u.note)”").font(.footnote).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    }
                }
                if !skipped.isEmpty {
                    Section {
                        ForEach(skipped, id: \.taskId) { u in
                            VStack(alignment: .leading, spacing: 8) {
                                Toggle(isOn: Binding(get: { keepUpdates.contains(u.taskId) }, set: { if $0 { keepUpdates.insert(u.taskId) } else { keepUpdates.remove(u.taskId) } })) {
                                    VStack(alignment: .leading) {
                                        Text("没做「\(taskTitle(u))」")
                                        if !u.note.isEmpty { Text("“\(u.note)”").font(.footnote).foregroundStyle(.secondary) }
                                    }
                                }
                                Picker("原因", selection: Binding(get: { u.reason ?? "other" }, set: { r in
                                    if let i = draft.taskUpdates.firstIndex(where: { $0.taskId == u.taskId }) { draft.taskUpdates[i].reason = r }
                                })) {
                                    ForEach(Reasons.all, id: \.self) { Text(Reasons.text[$0] ?? $0).tag($0) }
                                }
                            }
                        }
                    } header: { Text("没做的和原因") } footer: { Text("原因由 AI 判断，可以改。") }
                }
                Section { TextField("概况", text: $draft.summary, axis: .vertical) } header: { Text("当日的我 · 写到“记录”") }
                Section {
                    Picker("心情", selection: $draft.mood) { ForEach(1 ... 5, id: \.self) { Text(Labels.mood[$0]).tag($0) } }
                    Stepper("压力 \(draft.stress)/5", value: $draft.stress, in: 1 ... 5)
                    if !draft.stressSources.isEmpty { LabeledContent("压力来源", value: draft.stressSources.joined(separator: "、")) }
                    if let sl = draft.sleep {
                        LabeledContent("作息", value: [sl.bedtime.map { "\($0) 入睡" }, sl.wake.map { "\($0) 起床" }, sl.late ? "晚睡" : nil].compactMap { $0 }.joined(separator: " · "))
                    }
                }
                if !draft.events.isEmpty {
                    Section("当日的事件") { ForEach(draft.events, id: \.self) { ReviewMarkdown.inline($0) } }
                }
                if !draft.memoryCandidates.isEmpty {
                    Section {
                        ForEach(draft.memoryCandidates, id: \.self) { m in
                            Toggle(m, isOn: Binding(get: { keepMem.contains(m) }, set: { if $0 { keepMem.insert(m) } else { keepMem.remove(m) } }))
                        }
                    } header: { Text("要记住的事 · 写到“我的”") } footer: { Text("记住的内容可以随时在“我的”里查看、关闭或删除。") }
                }
            }
            .navigationTitle("确认 \(DateUtil.label(draft.date)) 的复盘")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        var d = draft
                        d.moodLabel = Labels.mood[d.mood]
                        d.taskUpdates = d.taskUpdates.filter { keepUpdates.contains($0.taskId) }
                        d.habitUpdates = (d.habitUpdates ?? []).filter { keepHabits.contains($0.habitId) }
                        let r = try await store.call("/journal", body: SaveBody(draft: d, keepMemories: Array(keepMem)), as: SaveResult.self)
                        onSaved(r.wrapUp)
                    } label: { Text("保存").bold() }
                }
            }
            .onAppear {
                keepUpdates = Set(draft.taskUpdates.map(\.taskId))
                keepHabits = Set((draft.habitUpdates ?? []).map(\.habitId))
            }
        }
    }

    private func habitTitle(_ id: String) -> String {
        store.state?.habits.first { $0.id == id }?.title ?? "习惯"
    }

    private func taskTitle(_ u: TaskUpdate) -> String {
        store.state?.goals.first { $0.id == u.goalId }?.tasks.first { $0.id == u.taskId }?.title ?? "任务"
    }

    private struct SaveBody: Encodable {
        var draft: JournalDraft
        var keepMemories: [String]
        func encode(to encoder: Encoder) throws {
            try draft.encode(to: encoder)
            var c = encoder.container(keyedBy: K.self)
            try c.encode(keepMemories, forKey: .keepMemories)
        }
        enum K: String, CodingKey { case keepMemories }
    }

    private struct SaveResult: Decodable {
        var wrapUp: ReviewWrapUp?
    }
}

// MARK: - 记录：时间线与规律

/// “我的 → 记录”：复盘时间线，以及生活因素和目标进展的规律。由“我的”页的 NavigationStack 推入
struct JournalView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var router: Router
    @State private var view = 0
    @State private var goalId = ""

    var body: some View {
        List {
            Section {
                Picker("", selection: $view) {
                    Text("时间线").tag(0)
                    Text("规律").tag(1)
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            if view == 0 {
                if let goals = store.state?.goals, !goals.isEmpty {
                    Section {
                        Picker("筛选", selection: $goalId) {
                            Text("全部复盘").tag("")
                            ForEach(goals) { g in Text(g.title).tag(g.id) }
                        }
                    }
                }
                timeline
            } else {
                PatternSections()
                TrendsSections()
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("记录")
    }

    private func related(_ j: JournalEntry, _ g: Goal) -> Bool {
        j.taskUpdates.contains { $0.goalId == g.id } || g.tasks.contains { $0.evidence == j.id }
    }

    private func dayProgress(_ date: String) -> String? {
        guard let s = store.state else { return nil }
        let ts = s.goals.filter { goalId.isEmpty || $0.id == goalId }.flatMap { $0.activeTasks.filter { $0.due == date } }
        let hs = s.habits.compactMap { $0.logs.first { $0.date == date } }
        var parts: [String] = []
        if !ts.isEmpty { parts.append("任务 \(ts.filter { $0.status == .done }.count)/\(ts.count)") }
        if !hs.isEmpty { parts.append("习惯 \(hs.filter(\.done).count)/\(hs.count)") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    @ViewBuilder
    private var timeline: some View {
        let all = store.state?.journals ?? []
        let goal = store.state?.goals.first { $0.id == goalId }
        let js = goal.map { g in all.filter { related($0, g) } } ?? all
        Section {
            if js.isEmpty {
                VStack(spacing: 8) {
                    Text(goal == nil ? "还没有记录" : "还没有和这个目标有关的复盘").font(.headline)
                    Text("从今天开始，花几分钟说说当天发生了什么。").font(.subheadline).foregroundStyle(.secondary)
                    Button("开始今日复盘") { router.tab = .review }.buttonStyle(.borderedProminent)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 16)
            }
            ForEach(js) { j in
                NavigationLink { EntryView(entry: j) } label: {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(spacing: 0) {
                            Text("\(Calendar.current.component(.day, from: DateUtil.parse(j.date)))").font(.title2.bold())
                            Text(DateUtil.weekday(j.date)).font(.caption2).foregroundStyle(.secondary)
                        }
                        .frame(width: 40)
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Circle().fill(Labels.moodColor[j.mood]).frame(width: 8, height: 8)
                                Text("\(Labels.mood[j.mood]) · 压力 \(j.stress)/5\(j.sleep?.bedtime.map { " · \($0) 入睡" } ?? "")").font(.caption).foregroundStyle(.secondary)
                            }
                            ReviewMarkdown.inline(j.summary).lineLimit(3)
                            if let p = dayProgress(j.date) { Text(p).font(.caption).foregroundStyle(.secondary) }
                            if !j.tags.isEmpty {
                                HStack(spacing: 4) { ForEach(j.tags, id: \.self) { Tag(text: $0, color: $0 == "晚睡" ? .alertRed : $0 == "目标进展" ? .wechatInk : .secondary) } }
                            }
                        }
                    }
                    .padding(.vertical, 2)
                }
                .swipeActions {
                    AsyncButton(role: .destructive) {
                        try await store.act("/journal/\(j.id)", method: "DELETE")
                    } label: { Label("删除", systemImage: "trash") }
                }
            }
        }
    }
}

struct EntryView: View {
    @EnvironmentObject var store: Store
    var entry: JournalEntry
    @State private var editing = false

    private var current: JournalEntry {
        store.state?.journals.first(where: { $0.id == entry.id }) ?? entry
    }

    var body: some View {
        let e = current
        List {
            Section { ReviewMarkdown(e.summary) }
            Section {
                LabeledContent("心情", value: Labels.mood[e.mood])
                LabeledContent("压力", value: "\(e.stress)/5" + (e.stressSources.isEmpty ? "" : " · " + e.stressSources.joined(separator: "、")))
                if let b = e.sleep?.bedtime { LabeledContent("入睡", value: b) }
            }
            if !e.events.isEmpty { Section("事件") { ForEach(e.events, id: \.self) { ReviewMarkdown($0) } } }
            if !e.taskUpdates.isEmpty {
                Section("同步的目标进展") {
                    ForEach(e.taskUpdates, id: \.taskId) { u in
                        Text(u.status == .done ? "完成了一项任务" : "没做（\(Reasons.text[u.reason ?? "other"] ?? "其他")）") + Text(u.note.isEmpty ? "" : "：\(u.note)").foregroundColor(.secondary)
                    }
                }
            }
            if let hs = e.habitUpdates, !hs.isEmpty {
                Section("同步的习惯打卡") {
                    ForEach(hs, id: \.habitId) { u in Text("\(u.done ? "做到了" : "没做到")\(u.value.map { "（\($0)）" } ?? "")") }
                }
            }
            Section("原始对话") {
                VStack(spacing: 12) { ForEach(Array(e.messages.enumerated()), id: \.offset) { Bubble(message: $1) } }
                    .listRowBackground(Color.chatBg)
            }
        }
        .navigationTitle("\(DateUtil.label(e.date)) \(DateUtil.weekday(e.date))")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("编辑") { editing = true }
            }
        }
        .sheet(isPresented: $editing) { EditEntrySheet(entry: e) }
    }
}

private struct EditEntrySheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var entry: JournalEntry
    @State private var summary: String
    @State private var mood: Int
    @State private var error: String?

    init(entry: JournalEntry) {
        self.entry = entry
        _summary = State(initialValue: entry.summary)
        _mood = State(initialValue: entry.mood)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("摘要") {
                    TextField("今日总结", text: $summary, axis: .vertical).lineLimit(3 ... 8)
                }
                Section("心情") {
                    Picker("心情", selection: $mood) {
                        ForEach(1 ... 5, id: \.self) { m in Text(Labels.mood[m]).tag(m) }
                    }
                    .pickerStyle(.segmented)
                }
                if let error {
                    Section { Text(error).font(.footnote).foregroundStyle(Color.alertRed) }
                }
            }
            .navigationTitle("编辑日记")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    AsyncButton {
                        error = nil
                        do {
                            try await store.act("/journal/\(entry.id)", method: "PATCH", body: [
                                "summary": .s(summary.trimmingCharacters(in: .whitespacesAndNewlines)),
                                "mood": .n(Double(mood)),
                            ] as [String: JSONValue])
                            dismiss()
                        } catch {
                            self.error = error.localizedDescription
                        }
                    } label: { Text("保存").bold() }
                }
            }
        }
    }
}

/// 记录 → 成长：每条规律带一个“去处理”，确认后写回成长
struct PatternSections: View {
    @EnvironmentObject var store: Store
    @State private var items: [Pattern] = []
    @State private var applied: [String: String] = [:]

    var body: some View {
        Group {
            if !items.isEmpty {
                Section {
                    ForEach(items) { p in
                        VStack(alignment: .leading, spacing: 6) {
                            Label("从记录中发现", systemImage: "sparkles").font(.caption).foregroundStyle(.secondary)
                            Text(p.title).font(.headline)
                            ReviewMarkdown(p.body).font(.subheadline).foregroundStyle(.secondary)
                            if !p.evidence.isEmpty {
                                DisclosureGroup("依据（\(p.evidence.count) 条）") { Bullets(items: p.evidence).font(.footnote).foregroundStyle(.secondary).padding(.top, 4) }
                                    .font(.footnote).tint(.wechatLink)
                            }
                            if let sg = p.suggestion {
                                VStack(alignment: .leading, spacing: 4) {
                                    ReviewMarkdown.inline(sg.label).font(.subheadline.bold())
                                    ReviewMarkdown.inline(sg.detail).font(.footnote).foregroundStyle(.secondary)
                                    if let m = applied[p.id] {
                                        Label(m, systemImage: "checkmark.circle.fill").font(.footnote).foregroundStyle(Color.wechatInk)
                                    } else {
                                        AsyncButton {
                                            let r = try await store.act("/patterns/\(p.id)/apply", as: [String: JSONAny].self)
                                            applied[p.id] = r["message"]?.string ?? "已调整"
                                        } label: { Text("去处理：应用这个调整") }
                                            .buttonStyle(.borderedProminent).controlSize(.small)
                                    }
                                }
                                .padding(10)
                                .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 8))
                            }
                        }
                        .padding(.vertical, 4)
                    }
                } header: { Text("生活因素 × 目标进展") } footer: { Text("基于近四周的复盘。调整只有你确认后才会生效。") }
            }
        }
        .task(id: store.state?.journals.count) {
            items = (try? await store.api.request("/patterns", as: [Pattern].self)) ?? []
        }
    }
}

/// 只取接口返回里的字符串字段
struct JSONAny: Decodable {
    var string: String?
    init(from decoder: Decoder) throws {
        string = try? decoder.singleValueContainer().decode(String.self)
    }
}

struct TrendsSections: View {
    @EnvironmentObject var store: Store

    private struct Point: Identifiable { var id: String { "\(name)\(day)" }; var day: Date; var value: Int; var name: String }

    var body: some View {
        let js = (store.state?.journals ?? []).filter { DateUtil.diff(store.today, $0.date) < 28 }
        if js.count < 3 {
            Section { Text("记录再多几天，我才能看出你的规律。").foregroundStyle(.secondary) }
        } else {
            let high = js.filter { $0.stress >= 4 }
            let late = js.filter { $0.sleep?.late == true }.count
            Section("近 4 周") {
                LabeledContent("记录", value: "\(js.count) 天")
                LabeledContent("平均心情", value: String(format: "%.1f / 5", Double(js.map(\.mood).reduce(0, +)) / Double(js.count)))
                LabeledContent("高压日（压力 ≥ 4）", value: "\(high.count) 天")
                LabeledContent("晚睡（晚于 23:30）", value: "\(late) 天")
            }
            Section("心情与压力") {
                let pts = js.flatMap { [Point(day: DateUtil.parse($0.date), value: $0.mood, name: "心情"), Point(day: DateUtil.parse($0.date), value: $0.stress, name: "压力")] }
                Chart(pts) { p in
                    LineMark(x: .value("日期", p.day), y: .value("分值", p.value)).foregroundStyle(by: .value("指标", p.name)).interpolationMethod(.monotone)
                    PointMark(x: .value("日期", p.day), y: .value("分值", p.value)).foregroundStyle(by: .value("指标", p.name)).symbolSize(30)
                }
                .chartForegroundStyleScale(["心情": Color.series[0], "压力": Color.series[1]])
                .chartYScale(domain: 1 ... 5)
                .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) { _ in AxisValueLabel(format: .dateTime.month().day()) } }
                .frame(height: 170)
                .padding(.vertical, 6)
            }
            let sources = Dictionary(js.flatMap(\.stressSources).map { ($0, 1) }, uniquingKeysWith: +).sorted { $0.value > $1.value }
            if !sources.isEmpty {
                Section("压力来源") {
                    ForEach(sources, id: \.key) { k, n in
                        HStack {
                            Text(k).frame(width: 40, alignment: .leading)
                            ProgressBar(value: Double(n) / Double(js.count))
                            Text("\(n) 天").font(.footnote).foregroundStyle(.secondary).frame(width: 40, alignment: .trailing)
                        }
                    }
                }
            }
        }
    }
}
