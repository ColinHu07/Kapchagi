import Foundation
import Photos
import UIKit
import Vision
import CryptoKit

/// Small image-model results are cached. A changed photo or model version invalidates them.
enum PhotoVisualLibrary {
    struct Cache: Codable { let analysis: VisualAssessment }
    static func normalizedImage(_ image: UIImage) throws -> CGImage {
        let scale = min(1, 768 / max(image.size.width, image.size.height))
        let size = CGSize(width: max(1, (image.size.width * scale).rounded()), height: max(1, (image.size.height * scale).rounded()))
        let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.preferredRange = .standard; format.opaque = true
        let normalized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        guard let cg = normalized.cgImage else { throw RecapError(message: "A preview could not be analyzed.") }
        return cg
    }
    static func cacheURL(_ asset: PHAsset) throws -> URL {
        let key = "\(VisualAssessment.version)|\(asset.localIdentifier)|\(asset.modificationDate?.timeIntervalSince1970 ?? 0)|\(asset.pixelWidth)x\(asset.pixelHeight)"
        let hash = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return try PhotoLibrary.folder("visual-analysis").appendingPathComponent(hash)
    }
    static func analyze(_ asset: PHAsset, token: WorkToken) throws -> VisualAssessment? {
        guard PhotoLibrary.eligible(asset) else { return nil }
        let url = try cacheURL(asset)
        if let data = try? Data(contentsOf: url.appendingPathExtension("json")), let cached = try? JSONDecoder().decode(Cache.self, from: data) { return cached.analysis }
        try token.check()
        let options = PHImageRequestOptions()
        options.isNetworkAccessAllowed = true
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .exact
        let done = DispatchSemaphore(value: 0)
        var image: UIImage?
        var failure: Error?
        let request = PhotoLibrary.manager.requestImage(for: asset, targetSize: CGSize(width: 768, height: 768), contentMode: .aspectFit, options: options) { value, info in
            if (info?[PHImageResultIsDegradedKey] as? Bool) == true { return }
            image = value; failure = info?[PHImageErrorKey] as? Error; done.signal()
        }
        try PhotoLibrary.wait(done, token: token, timeout: 35) { PhotoLibrary.manager.cancelImageRequest(request) }
        if let failure { throw failure }
        guard let image else { throw RecapError(message: "A preview could not download from iCloud.") }
        // Normalize EXIF orientation before Vision sees the thumbnail.
        let cg = try normalizedImage(image)
        let (analysis, feature) = try VisualAnalysis.inspect(cg) { try token.check() }
        try token.check()
        if let feature {
            let data = try NSKeyedArchiver.archivedData(withRootObject: feature, requiringSecureCoding: true)
            try data.write(to: url.appendingPathExtension("feature"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        try JSONEncoder().encode(Cache(analysis: analysis)).write(to: url.appendingPathExtension("json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return analysis
    }
    static func feature(_ asset: PHAsset) -> VNFeaturePrintObservation? {
        guard let url = try? cacheURL(asset), let data = try? Data(contentsOf: url.appendingPathExtension("feature")) else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: VNFeaturePrintObservation.self, from: data)
    }
    struct DatedFeature { let date: Date; let feature: VNFeaturePrintObservation }
    static func datedFeature(_ asset: PHAsset) -> DatedFeature? {
        guard let date = asset.creationDate, let value = feature(asset) else { return nil }
        return DatedFeature(date: date, feature: value)
    }
    static func isDuplicate(_ asset: PHAsset, of chosen: [DatedFeature], token: WorkToken) throws -> Bool {
        guard let feature = feature(asset) else { return false }
        for other in chosen {
            try token.check()
            // Similar shots from one event compete; only near-identical copies
            // are suppressed across different visits to the same place.
            let sameEvent = abs((asset.creationDate ?? .distantPast).timeIntervalSince(other.date)) < 48 * 3600
            var distance: Float = 1
            try feature.computeDistance(&distance, to: other.feature)
            if distance < (sameEvent ? VisualAnalysis.nearDuplicateDistance : 0.10) { return true }
        }
        return false
    }
    static func json(_ analysis: VisualAssessment) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(analysis)) as? [String: Any] ?? [:]
    }
}
