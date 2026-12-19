import SwiftUI

/// Keep Foundation's inline styles, and turn block intents into native SwiftUI layout.
struct ReviewMarkdown: View {
    struct Block {
        var text = AttributedString()
        var heading: Int?
        var marker: String?
        var quote = false
        var divider = false
        var code = false
        var rows: [[AttributedString]] = []
    }

    // Compact labels sit inside navigation links and buttons. Keep inline styles
    // without adding nested links, text selection or a scrolling table.
    static func inline(_ source: String) -> Text {
        let label = source.replacingOccurrences(of: #"^#{1,6}\s+"#, with: "", options: .regularExpression)
        guard var text = try? AttributedString(markdown: label,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else {
            return Text(verbatim: source)
        }
        text.link = nil
        return Text(text)
    }

    @Environment(\.font) private var bodyFont
    let blocks: [Block]

    init(_ source: String) {
        guard let parsed = try? AttributedString(markdown: source), !parsed.characters.isEmpty else {
            blocks = [Block(text: AttributedString(source))]
            return
        }
        var result: [Block] = []
        var previousID: Int?
        for run in parsed.runs {
            let intents = run.presentationIntent?.components ?? []
            let table = intents.first { if case .table = $0.kind { return true }; return false }
            let id = table?.identity ?? intents.first?.identity
            if result.isEmpty || id != previousID { result.append(Block()) }
            previousID = id
            let index = result.count - 1
            var piece = AttributedString(parsed[run.range])
            piece.presentationIntent = nil
            if run.inlinePresentationIntent?.contains(.code) == true {
                piece.font = .system(.body, design: .monospaced)
                piece.backgroundColor = Color.secondary.opacity(0.14)
            }
            var ordered = false
            var number: Int?
            var column = 0
            var row = 0
            var width = 0
            for intent in intents {
                switch intent.kind {
                case .header(let level): result[index].heading = level
                case .blockQuote: result[index].quote = true
                case .thematicBreak: result[index].divider = true
                case .codeBlock: result[index].code = true
                case .listItem(let n): if number == nil { number = n }
                case .orderedList: ordered = true
                case .table(let columns): width = columns.count
                case .tableRow(let n): row = n
                case .tableCell(let n): column = n
                default: break
                }
            }
            if let number { result[index].marker = ordered ? "\(number)." : "•" }
            if width > column {
                while result[index].rows.count <= row {
                    result[index].rows.append(Array(repeating: AttributedString(), count: width))
                }
                result[index].rows[row][column].append(piece)
            } else {
                result[index].text.append(piece)
            }
        }
        blocks = result
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(blocks.indices, id: \.self) { index in
                blockView(blocks[index])
            }
        }
        .lineSpacing(3)
        .textSelection(.enabled)
    }

    @ViewBuilder
    private func blockView(_ block: Block) -> some View {
        if block.divider {
            Divider().padding(.vertical, 3)
        } else if let header = block.rows.first {
            if header.count > 2 {
                ScrollView(.horizontal) { table(block.rows, wide: true) }
            } else {
                table(block.rows, wide: false)
            }
        } else if block.code {
            ScrollView(.horizontal) {
                Text(block.text).font(.system(.callout, design: .monospaced)).fixedSize()
            }
            .padding(10)
            .background(.secondary.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if let marker = block.marker { Text(marker).foregroundStyle(Color.wechatInk) }
                Text(block.text)
                    .font(block.heading.map { $0 <= 2 ? Font.title3.bold() : Font.headline } ?? bodyFont ?? .body)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.leading, block.quote ? 12 : 0)
            .overlay(alignment: .leading) {
                if block.quote { Capsule().fill(Color.wechatInk).frame(width: 3) }
            }
        }
    }

    private func table(_ rows: [[AttributedString]], wide: Bool) -> some View {
        VStack(spacing: 0) {
            ForEach(rows.indices, id: \.self) { row in
                if row > 0 { Divider() }
                HStack(alignment: .top, spacing: 0) {
                    ForEach(rows[row].indices, id: \.self) { column in
                        Text(rows[row][column])
                            .font(row == 0 ? .subheadline.bold() : .callout)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(8)
                            .frame(width: wide ? 156 : nil)
                    }
                }
                .background(row == 0 ? Color.wechat.opacity(0.13) : Color.clear)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(.secondary.opacity(0.24)))
    }
}
