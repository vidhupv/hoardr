import AppKit
import AVFoundation
import Foundation
import ImageIO
import PDFKit
import QuickLookThumbnailing
import UniformTypeIdentifiers

private let thumbnailSide = 1024

private enum HelperError: LocalizedError {
    case usage
    case missingTrashLocation
    case invalidRestoreSource
    case unavailablePreview

    var errorDescription: String? {
        switch self {
        case .usage:
            return "Usage: hoardr-helper thumb <source> <output.png> | trash <source> | restore <trashed> <original>"
        case .missingTrashLocation:
            return "macOS did not return the item's Trash location."
        case .invalidRestoreSource:
            return "The restore source is outside the macOS Trash."
        case .unavailablePreview:
            return "A content preview is unavailable for this file."
        }
    }
}

private func fail(_ error: Error) -> Never {
    let message = Data((error.localizedDescription + "\n").utf8)
    FileHandle.standardError.write(message)
    exit(EXIT_FAILURE)
}

private func imagePreview(_ url: URL) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: thumbnailSide,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
}

@available(macOS 13.0, *)
private func videoPreview(_ url: URL) async -> CGImage? {
    let asset = AVURLAsset(url: url)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: thumbnailSide, height: thumbnailSide)
    if let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 {
        let seconds = min(2, duration.seconds * 0.15)
        let position = CMTime(seconds: seconds, preferredTimescale: 600)
        if let frame = try? await generator.image(at: position) {
            return frame.image
        }
    }
    return try? await generator.image(at: .zero).image
}

private func quickLookPreview(_ url: URL) async -> CGImage? {
    let size = CGSize(width: thumbnailSide, height: thumbnailSide)
    let request = QLThumbnailGenerator.Request(fileAt: url, size: size, scale: 1, representationTypes: .thumbnail)
    return try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request).cgImage
}

private func pdfPreview(_ url: URL) -> CGImage? {
    guard let document = PDFDocument(url: url), let page = document.page(at: 0) else { return nil }
    let size = CGSize(width: thumbnailSide, height: thumbnailSide)
    return withExtendedLifetime(document) {
        let preview = page.thumbnail(of: size, for: .cropBox)
        return preview.cgImage(forProposedRect: nil, context: nil, hints: nil)
    }
}

private func textPreview(_ url: URL) -> CGImage? {
    guard
        let file = try? FileHandle(forReadingFrom: url),
        let data = try? file.read(upToCount: 8192),
        let body = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .utf16),
        !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { return nil }

    let size = CGSize(width: thumbnailSide, height: thumbnailSide)
    let image = NSImage(size: size, flipped: false) { rect in
        NSColor.white.setFill()
        rect.fill()
        let attributes: [NSAttributedString.Key: Any] = [
            .foregroundColor: NSColor.black,
            .font: NSFont.monospacedSystemFont(ofSize: 14, weight: .regular),
        ]
        NSAttributedString(string: body, attributes: attributes).draw(
            with: rect.insetBy(dx: 22, dy: 20),
            options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine]
        )
        return true
    }
    return image.cgImage(forProposedRect: nil, context: nil, hints: nil)
}

@available(macOS 13.0, *)
private func createThumbnail(for url: URL, at destination: URL) async throws {
    let type = try? url.resourceValues(forKeys: [.contentTypeKey]).contentType
    let preview: CGImage
    if type?.conforms(to: .image) == true, let image = imagePreview(url) {
        preview = image
    } else if type?.conforms(to: .movie) == true, let image = await videoPreview(url) {
        preview = image
    } else if type?.conforms(to: .pdf) == true, let image = pdfPreview(url) {
        preview = image
    } else if let image = await quickLookPreview(url) {
        preview = image
    } else if type?.conforms(to: .text) == true, let image = textPreview(url) {
        preview = image
    } else {
        throw HelperError.unavailablePreview
    }
    try writePNG(preview, to: destination)
}

private func writePNG(_ image: CGImage, to destination: URL) throws {
    let data = NSMutableData()
    guard let encoder = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
        throw CocoaError(.fileWriteUnknown)
    }
    CGImageDestinationAddImage(encoder, image, nil)
    guard CGImageDestinationFinalize(encoder) else { throw CocoaError(.fileWriteUnknown) }
    try (data as Data).write(to: destination, options: .atomic)
}

private func restore(_ source: URL, to destination: URL) throws {
    let fileManager = FileManager.default
    let trash = try fileManager.url(for: .trashDirectory, in: .userDomainMask, appropriateFor: source, create: false)
    let trashPath = trash.resolvingSymlinksInPath().standardizedFileURL.path
    let sourceDirectory = source.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path
    guard sourceDirectory == trashPath else { throw HelperError.invalidRestoreSource }
    try fileManager.moveItem(at: source, to: destination)
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let command = arguments.first else { fail(HelperError.usage) }

do {
    switch (command, arguments.count) {
    case ("thumb", 3):
        if #available(macOS 13.0, *) {
            DispatchQueue.global().asyncAfter(deadline: .now() + 15) {
                fail(HelperError.unavailablePreview)
            }
            Task {
                do {
                    try await createThumbnail(
                        for: URL(fileURLWithPath: arguments[1]),
                        at: URL(fileURLWithPath: arguments[2])
                    )
                    exit(EXIT_SUCCESS)
                } catch {
                    fail(error)
                }
            }
            dispatchMain()
        }
        throw HelperError.unavailablePreview
    case ("trash", 2):
        var trashed: NSURL?
        try FileManager.default.trashItem(at: URL(fileURLWithPath: arguments[1]), resultingItemURL: &trashed)
        guard let path = trashed?.path else { throw HelperError.missingTrashLocation }
        FileHandle.standardOutput.write(Data(path.utf8))
    case ("restore", 3):
        try restore(URL(fileURLWithPath: arguments[1]), to: URL(fileURLWithPath: arguments[2]))
    default:
        throw HelperError.usage
    }
} catch {
    fail(error)
}
