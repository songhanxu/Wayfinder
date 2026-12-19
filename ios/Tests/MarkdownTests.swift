import SwiftUI

// macOS: swiftc ios/Wayfinder/ReviewMarkdown.swift ios/Tests/MarkdownTests.swift -o /tmp/wf-md && /tmp/wf-md
extension Color {
    static let wechatInk = wechat
    static let wechat = Color(red: 7 / 255, green: 193 / 255, blue: 96 / 255)
}

@main
struct MarkdownTests {
    @MainActor static func main() throws {
        let review = ReviewMarkdown("""
        ## 今天的阅读

        你读了 **4 小时**，哪一段最打动你？

        - 梳理目标岗位
        - 看完一章

        > 把喜欢的句子记下来。

        | 习惯 | 进度 |
        | --- | --- |
        | 阅读 | **完成** |
        """)
        let blocks = review.blocks
        precondition(blocks.first?.heading == 2)
        precondition(blocks.compactMap(\.marker) == ["•", "•"])
        precondition(blocks.contains { $0.quote })
        let rows = blocks.last!.rows
        precondition(rows.map(\.count) == [2, 2])
        precondition(String(rows[1][1].characters) == "完成")
        precondition(rows[1][1].runs.first?.inlinePresentationIntent?.contains(.stronglyEmphasized) == true)

        let plan = ReviewMarkdown("""
        1. 整理简历
        2. 复盘面试

        ```swift
        let hours = 2 * 2
        ```

        | 目标 | 进度 | 下一步 |
        | --- | --- | --- |
        | 阅读 | 4 小时 | 做笔记 |
        """)
        precondition(plan.blocks.compactMap(\.marker) == ["1.", "2."])
        precondition(plan.blocks.contains { $0.code && $0.text.characters.contains("*") })
        precondition(plan.blocks.last?.rows.map(\.count) == [3, 3])
        for scheme in [ColorScheme.light, .dark] {
            let card = VStack(alignment: .leading) {
                ReviewMarkdown.inline("### **今日复盘**").font(.headline)
                review
                plan
            }.frame(width: 260).environment(\.colorScheme, scheme)
            precondition(ImageRenderer(content: card).cgImage?.width == 260)
        }
        print("PASS: review Markdown")
    }
}
