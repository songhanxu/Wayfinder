import SwiftUI

/// 开屏：和 App 图标同一套图形——微信绿底上，一条白色路线自己画出来，终点落下一个点，再出现“路书”。
/// 系统启动屏与动画首帧共用路线底图，避免冷启动时只显示背景色。
struct SplashView: View {
    /// 数据还没加载完时，终点会轻轻呼吸，表示还在准备
    var waiting: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn: CGFloat = 0
    @State private var dotIn = false
    @State private var ripple = false
    @State private var textIn = false
    @State private var breathe = false

    var body: some View {
        ZStack {
            Color("LaunchBackground")
            // 160 × 240 的居中画布。路线从 (16, 16) 开始，文字高度不影响图形位置。
            Image("LaunchRoute")
                .overlay(alignment: .topLeading) {
                    RouteMark(drawn: drawn, dotScale: dotIn ? (breathe ? 1.12 : 1) : 0, ripple: ripple)
                        .frame(width: 132, height: 96)
                        .offset(x: 16, y: 16)
                }
            VStack(spacing: 6) {
                Text("路书")
                    .font(.system(size: 30, weight: .semibold))
                    .tracking(6)
                Text("把目标走到终点")
                    .font(.subheadline)
                    .opacity(0.85)
            }
            .foregroundStyle(.white)
            .opacity(textIn ? 1 : 0)
            .offset(y: textIn ? 0 : 8)
            .alignmentGuide(VerticalAlignment.center) { _ in -20 }
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("路书，把目标走到终点")
        .onAppear(perform: play)
        .onChange(of: waiting) { _, w in if !w { breathe = false } }
    }

    private func play() {
        if reduceMotion {
            drawn = 1; dotIn = true; textIn = true
            return
        }
        withAnimation(.easeInOut(duration: 0.65)) { drawn = 1 }
        withAnimation(.spring(response: 0.35, dampingFraction: 0.55).delay(0.55)) { dotIn = true }
        withAnimation(.easeOut(duration: 0.7).delay(0.6)) { ripple = true }
        withAnimation(.easeOut(duration: 0.4).delay(0.7)) { textIn = true }
        // 加载慢的时候，终点开始缓慢呼吸
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.3) {
            guard waiting else { return }
            withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) { breathe = true }
        }
    }
}

/// 图标里的路线和终点。坐标取自 1024×1024 的 App 图标，按包围盒归一化
private struct RouteMark: View {
    var drawn: CGFloat
    var dotScale: CGFloat
    var ripple: Bool

    // 图标坐标（左上角为原点）：折线四个点 + 终点圆心
    private static let points: [CGPoint] = [CGPoint(x: 230, y: 694), CGPoint(x: 420, y: 464), CGPoint(x: 560, y: 574), CGPoint(x: 750, y: 334)]
    private static let dot = CGPoint(x: 780, y: 304)
    private static let bounds = CGRect(x: 230, y: 244, width: 610, height: 450)

    var body: some View {
        GeometryReader { geo in
            let s = min(geo.size.width / Self.bounds.width, geo.size.height / Self.bounds.height)
            let map = { (p: CGPoint) in CGPoint(x: (p.x - Self.bounds.minX) * s, y: (p.y - Self.bounds.minY) * s) }
            let line = 64 * s
            let r = 60 * s
            let c = map(Self.dot)
            ZStack(alignment: .topLeading) {
                Path { p in
                    p.addLines(Self.points.map(map))
                }
                .trim(from: 0, to: drawn)
                .stroke(.white, style: StrokeStyle(lineWidth: line, lineCap: .round, lineJoin: .round))

                Circle()
                    .stroke(.white.opacity(ripple ? 0 : 0.6), lineWidth: 3)
                    .frame(width: r * 2, height: r * 2)
                    .scaleEffect(ripple ? 2.2 : 1)
                    .position(c)
                    .opacity(dotScale > 0 ? 1 : 0)

                Circle()
                    .fill(.white)
                    .frame(width: r * 2, height: r * 2)
                    .scaleEffect(dotScale)
                    .position(c)
            }
        }
    }
}
