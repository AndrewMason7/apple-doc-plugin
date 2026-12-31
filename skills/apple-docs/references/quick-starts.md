# Modern SwiftUI, `@Observable` & SwiftData Quick Starts

Drop-in Swift 6.2 / iOS 27.4 starter patterns extracted from the `apple-docs` skill. Always verify exact parameter labels and deployment floors with `get_documentation` before adapting to a specific target OS.

---

## 1. Modern SwiftUI & Concurrency

```swift
import SwiftUI

struct ProductListView: View {
    @State private var products: [Product] = []
    @State private var isLoading = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            List(products) { product in
                NavigationLink(value: product) {
                    ProductRow(product: product)
                }
            }
            .navigationTitle("Products")
            .navigationDestination(for: Product.self) { product in
                ProductDetailView(product: product)
            }
            .overlay {
                if isLoading {
                    ProgressView("Loading products...")
                } else if let errorMessage {
                    ContentUnavailableView(
                        "Unable to Load",
                        systemImage: "exclamationmark.triangle",
                        description: Text(errorMessage)
                    )
                }
            }
            .task {
                await loadProducts()
            }
            .refreshable {
                await loadProducts()
            }
        }
    }

    private func loadProducts() async {
        isLoading = true
        defer { isLoading = false }
        do {
            products = try await APIClient.shared.fetchProducts()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
```

---

## 2. Modern State & Observation (`@Observable`)

```swift
import SwiftUI
import Observation

@Observable
@MainActor
final class OrderViewModel {
    var items: [OrderItem] = []
    var isSubmitting = false

    var totalCost: Decimal {
        items.reduce(0) { $0 + $1.price * Decimal($1.quantity) }
    }

    func addItem(_ item: OrderItem) {
        items.append(item)
    }

    func submitOrder() async throws {
        isSubmitting = true
        defer { isSubmitting = false }
        try await APIClient.shared.submit(items: items)
        items.removeAll()
    }
}

struct OrderView: View {
    @Bindable var viewModel: OrderViewModel

    var body: some View {
        Form {
            Section("Items") {
                ForEach($viewModel.items) { $item in
                    Stepper("\(item.title): \(item.quantity)", value: $item.quantity, in: 1...99)
                }
            }
            Section {
                LabeledContent("Total", value: viewModel.totalCost.formatted(.currency(code: "USD")))
                Button("Submit Order") {
                    Task {
                        try? await viewModel.submitOrder()
                    }
                }
                .disabled(viewModel.items.isEmpty || viewModel.isSubmitting)
            }
        }
    }
}
```

---

## 3. SwiftData Persistence

```swift
import SwiftUI
import SwiftData

@Model
final class Note {
    var title: String
    var content: String
    var createdAt: Date

    init(title: String, content: String, createdAt: Date = .now) {
        self.title = title
        self.content = content
        self.createdAt = createdAt
    }
}

struct NotesListView: View {
    @Environment(\.modelContext) private var modelContext
    @Query(sort: \Note.createdAt, order: .reverse) private var notes: [Note]

    var body: some View {
        NavigationStack {
            List {
                ForEach(notes) { note in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(note.title).font(.headline)
                        Text(note.createdAt.formatted(date: .abbreviated, time: .shortened))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                .onDelete(perform: deleteNotes)
            }
            .navigationTitle("Notes")
            .toolbar {
                Button("Add", systemImage: "plus") {
                    addSampleNote()
                }
            }
        }
    }

    private func addSampleNote() {
        let note = Note(title: "New Note", content: "Captured at \(Date.now.formatted())")
        modelContext.insert(note)
    }

    private func deleteNotes(at offsets: IndexSet) {
        for index in offsets {
            modelContext.delete(notes[index])
        }
    }
}
```
