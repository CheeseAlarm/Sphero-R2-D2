import Foundation
import Observation

/// A list the user can edit, saved as readable JSON.
@MainActor @Observable public final class Library<Item: Codable & Identifiable> where Item.ID == UUID {
    public var items: [Item] { didSet { save() } }
    public private(set) var saveError: String?
    @ObservationIgnored private let file: URL

    public init(file: URL, defaults: [Item] = []) {
        self.file = file
        if let data = try? Data(contentsOf: file) {
            if let saved = try? JSONDecoder().decode([Item].self, from: data) {
                items = saved
            } else {
                // Keep an unreadable file for rescue rather than overwriting it.
                try? FileManager.default.moveItem(at: file, to: file.appendingPathExtension("unreadable-\(Int(Date().timeIntervalSince1970))"))
                items = defaults
            }
        } else {
            items = defaults
        }
    }

    /// Adds the item, or replaces the one with the same id.
    public func put(_ item: Item) {
        if let index = items.firstIndex(where: { $0.id == item.id }) { items[index] = item } else { items.append(item) }
    }

    private func save() {
        do {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(items).write(to: file, options: .atomic)
            saveError = nil
        } catch { saveError = error.localizedDescription }
    }
}
