import CoreGraphics
import Foundation
if let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] {
    for w in list {
        let owner = w["kCGWindowOwnerName"] as? String ?? "?"
        if owner.lowercased().contains("shift") {
            let id = w["kCGWindowNumber"] as? Int ?? -1
            let b = w["kCGWindowBounds"] as? [String: Any] ?? [:]
            print("WIN \(id) \(b)")
        }
    }
}
