// swiftc -parse-as-library ios/Wayfinder/Models.swift ios/Tests/PlanRoundTrip.swift -o /tmp/wayfinder-roundtrip
import Foundation

@main
struct PlanRoundTrip {
    static func main() throws {
        let decoder = JSONDecoder()
        let encoder = JSONEncoder()
        let profile = try decoder.decode(Profile.self, from: Data("""
        {"name":"测试","age":0,"occupation":"","education":"","yearsExp":0,"skills":[],"weeklyHours":6,
        "riskPreference":"medium","priorities":[],"permissions":{"useJournal":false,"useFinance":false,"proactive":false},
        "availableDays":[6,7],"timeWindow":"晚上","awayUntil":"2027-01-03"}
        """.utf8))
        let restored = try decoder.decode(Profile.self, from: encoder.encode(profile))
        precondition(restored.availableDays == [6,7] && restored.timeWindow == "晚上" && restored.awayUntil == "2027-01-03")
        let goal = try decoder.decode(Goal.self, from: Data("""
        {"id":"g","title":"测试","why":"","horizon":"mid","deadline":"2027-02-02","createdAt":"2026-12-26",
        "status":"active","weeklyHours":6,"tasks":[],"adjustments":[],"keywords":["摸底"],
        "feasibility":{"score":80,"verdict":"可行","strengths":[],"gaps":[],"risks":[]},
        "milestones":[{"id":"m","title":"准备","level":"phase","start":"2026-12-26","end":"2027-02-02",
        "weekly":[{"weekday":6,"title":"听力","estimateHours":1.5}],
        "oneOff":[{"due":"2027-01-09","title":"模拟","estimateHours":2}]}]}
        """.utf8))
        let saved = try decoder.decode(Goal.self, from: encoder.encode(goal))
        precondition(saved.keywords == ["摸底"])
        precondition(saved.milestones.first?.weekly?.first?.weekday == 6)
        precondition(saved.milestones.first?.oneOff?.first?.due == "2027-01-09")
        print("Profile and plan round trips passed")
    }
}
