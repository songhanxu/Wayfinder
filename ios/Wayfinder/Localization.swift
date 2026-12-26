import Foundation
import SwiftUI

/// 应用语言设置：默认跟随系统（中文地区/语言用简体中文，其余地区自动用英文），支持在“我的 → 语言”随时切换。
enum AppLanguage: String, CaseIterable, Identifiable {
    case system
    case zhHans = "zh-Hans"
    case en

    var id: String { rawValue }

    static let storageKey = "appLanguage"

    static var saved: AppLanguage {
        get {
            guard let raw = UserDefaults.standard.string(forKey: storageKey),
                  let lang = AppLanguage(rawValue: raw) else { return .system }
            return lang
        }
        set {
            UserDefaults.standard.set(newValue.rawValue, forKey: storageKey)
        }
    }

    /// 根据当前选择与系统首选语言解析为实际使用的语言代码（zh-Hans 或 en）
    var resolvedCode: String {
        switch self {
        case .zhHans: return "zh-Hans"
        case .en: return "en"
        case .system:
            let preferred = Locale.preferredLanguages.first?.lowercased() ?? "zh-hans"
            return preferred.hasPrefix("zh") ? "zh-Hans" : "en"
        }
    }

    var isEnglish: Bool { resolvedCode == "en" }
    var locale: Locale { Locale(identifier: resolvedCode) }
    var acceptLanguageHeader: String { isEnglish ? "en-US,en;q=0.9" : "zh-CN,zh;q=0.9" }
    var speechLocaleIdentifier: String { isEnglish ? "en-US" : "zh-CN" }

    var displayName: String {
        switch self {
        case .system: return L("跟随系统", "Follow System")
        case .zhHans: return "简体中文"
        case .en: return "English"
        }
    }

    static var currentIsEnglish: Bool { saved.isEnglish }
    static var currentAcceptLanguage: String { saved.acceptLanguageHeader }
    static var currentSpeechLocale: String { saved.speechLocaleIdentifier }
}

/// 轻量中英文双语文本辅助，配合 RootView 的 `.id(store.language.rawValue)` 实现零重启即时切换。
func L(_ zh: String, _ en: String) -> String {
    AppLanguage.currentIsEnglish ? en : zh
}
