import Foundation
import Photos
import AVFoundation
import UIKit
import ImageIO
import CryptoKit
import CoreLocation

struct RecapError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}
final class WorkToken {
    private let lock = NSLock()
    private var stopped = false
    var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
    func cancel() { lock.lock(); stopped = true; lock.unlock() }
    func check() throws { if cancelled { throw RecapError(message: "Cancelled.") } }
}

enum PhotoLibrary {
    static let manager = PHCachingImageManager()
    static var support: URL {
        let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Kapchagi", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var url = directory; var values = URLResourceValues(); values.isExcludedFromBackup = true; try? url.setResourceValues(values)
        return directory
    }
    static func folder(_ name: String) throws -> URL {
        let url = support.appendingPathComponent(name, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
    static func previewURL(_ id: String) throws -> URL {
        let hash = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
        return try folder("previews").appendingPathComponent(hash + ".jpg")
    }
    static func authorized() -> Bool { let status = PHPhotoLibrary.authorizationStatus(for: .readWrite); return status == .authorized || status == .limited }
    static func status() -> String {
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized: return "authorized"
        case .limited: return "limited"
        case .denied: return "denied"
        case .restricted: return "restricted"
        default: return "notDetermined"
        }
    }
    static func asset(_ id: String) throws -> PHAsset {
        guard authorized() else { throw RecapError(message: "Allow photo access in Settings to use your library.") }
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { throw RecapError(message: "A photo is no longer available. Refresh your library.") }
        return asset
    }
    static func eligible(_ asset: PHAsset) -> Bool {
        guard !asset.isHidden, asset.creationDate != nil, asset.pixelWidth > 0, asset.pixelHeight > 0 else { return false }
        guard asset.mediaType == .image || asset.mediaType == .video else { return false }
        if asset.mediaSubtypes.contains(.photoScreenshot) || asset.mediaSubtypes.contains(.videoScreenRecording) { return false }
        let name = PHAssetResource.assetResources(for: asset).first?.originalFilename.lowercased() ?? ""
        return !name.contains("screenshot") && !name.contains("screen recording") && !name.contains("screen_recording") && !name.hasPrefix("kapchagi-2026-")
    }
    static func metadata(_ asset: PHAsset) -> [String: Any] {
        var data: [String: Any] = ["id":asset.localIdentifier, "name":PHAssetResource.assetResources(for:asset).first?.originalFilename ?? "Photo", "kind":asset.mediaType == .video ? "video" : "image", "captureTime":ISO8601DateFormatter().string(from:asset.creationDate ?? .distantPast), "width":asset.pixelWidth, "height":asset.pixelHeight, "durationMs":asset.duration*1000, "favorite":asset.isFavorite]
        if let burst = asset.burstIdentifier { data["burstId"] = burst }
        data["captureDay"] = captureDay(asset, timeZone: .current)
        return data
    }
    static func captureDay(_ asset: PHAsset, timeZone: TimeZone) -> String {
        let formatter = DateFormatter(); formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier:"en_US_POSIX"); formatter.timeZone = timeZone; formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from:asset.creationDate ?? .distantPast)
    }
    struct PlaceCache: Codable { let latitude: Double; let longitude: Double; let place: String; let timeZone: String }
    /// Uses existing photo coordinates, never the device's current location.
    /// Reverse geocoding sends rounded coordinates to Apple's place-name service.
    static func places(_ ids: [String], token: WorkToken) throws -> [[String:Any]] {
        let url = support.appendingPathComponent("places-v1.json")
        var cache = (try? JSONDecoder().decode([PlaceCache].self, from:Data(contentsOf:url))) ?? []
        var results: [[String:Any]] = []; var requests = 0; var offline = false
        for id in ids.prefix(180) {
            try token.check()
            guard let asset = try? asset(id), let location = asset.location,
                  CLLocationCoordinate2DIsValid(location.coordinate), location.horizontalAccuracy >= 0 else { continue }
            var found = cache.first { CLLocation(latitude:$0.latitude,longitude:$0.longitude).distance(from:location) < 2_000 }
            if found == nil && requests < 20 && !offline {
                requests += 1
                let rounded = CLLocation(latitude:(location.coordinate.latitude*100).rounded()/100, longitude:(location.coordinate.longitude*100).rounded()/100)
                let semaphore = DispatchSemaphore(value:0); let geocoder = CLGeocoder()
                var placemark: CLPlacemark?
                DispatchQueue.main.async {
                    geocoder.reverseGeocodeLocation(rounded, preferredLocale:Locale(identifier:"en_US")) { places, _ in
                        placemark = places?.first; semaphore.signal()
                    }
                }
                do { try wait(semaphore,token:token,timeout:6) { geocoder.cancelGeocode() } }
                catch { try token.check(); offline = true }
                if let placemark, let name = placemark.locality ?? placemark.administrativeArea ?? placemark.country {
                    found = PlaceCache(latitude:rounded.coordinate.latitude,longitude:rounded.coordinate.longitude,place:name,timeZone:(placemark.timeZone ?? .current).identifier)
                    cache.append(found!)
                } else { offline = true }
            }
            if let found {
                results.append(["id":id,"place":found.place,"captureDay":captureDay(asset,timeZone:TimeZone(identifier:found.timeZone) ?? .current)])
            }
        }
        if let data = try? JSONEncoder().encode(Array(cache.suffix(500))) { try? data.write(to:url,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication]) }
        return results
    }
    static func wait(_ semaphore: DispatchSemaphore, token: WorkToken, timeout: TimeInterval = 120, cancel: () -> Void) throws {
        let deadline = Date().addingTimeInterval(timeout)
        while semaphore.wait(timeout: .now() + 0.2) == .timedOut {
            if token.cancelled { cancel(); try token.check() }
            if Date() > deadline { cancel(); throw RecapError(message: "A photo could not download from iCloud. Check your connection and try again.") }
        }
        try token.check()
    }
    static func prepare(_ asset: PHAsset, token: WorkToken, manual: Bool = false) throws -> [String: Any]? {
        guard eligible(asset) else { return nil }
        // Manual previews must never bypass camera-metadata checks in auto selection.
        let url = try previewURL((manual ? "manual:" : "") + asset.localIdentifier)
        var data = metadata(asset)
        if manual { data["manual"] = true }
        // Recheck asset membership/authorization before reusing an app-local cache.
        if FileManager.default.fileExists(atPath:url.path) { data["previewPath"] = url.absoluteString; return data }
        let image: UIImage
        if asset.mediaType == .image {
            let options = PHImageRequestOptions(); options.isNetworkAccessAllowed = true; options.deliveryMode = .highQualityFormat; options.version = .current
            let semaphore = DispatchSemaphore(value:0); var bytes: Data?; var photoError: Error?
            let request = manager.requestImageDataAndOrientation(for:asset, options:options) { value, _, _, info in
                bytes = value; photoError = info?[PHImageErrorKey] as? Error; semaphore.signal()
            }
            try wait(semaphore,token:token) { manager.cancelImageRequest(request) }
            if let photoError { throw photoError }
            guard let bytes, let source = CGImageSourceCreateWithData(bytes as CFData,nil) else { throw RecapError(message:"This photo could not be read.") }
            let properties = CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any]
            let tiff = properties?[kCGImagePropertyTIFFDictionary] as? [CFString:Any]
            let make = tiff?[kCGImagePropertyTIFFMake] as? String ?? ""
            let model = tiff?[kCGImagePropertyTIFFModel] as? String ?? ""
            guard manual || !make.isEmpty || !model.isEmpty else { return nil }
            data["camera"] = [make,model].filter{ !$0.isEmpty }.joined(separator:" ")
            let settings: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:1800,kCGImageSourceShouldCacheImmediately:true]
            guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source,0,settings as CFDictionary) else { throw RecapError(message:"This photo could not be decoded.") }
            image = UIImage(cgImage:thumbnail)
        } else {
            let semaphore = DispatchSemaphore(value:0); var result: UIImage?
            let options = PHImageRequestOptions(); options.isNetworkAccessAllowed = true; options.deliveryMode = .highQualityFormat; options.resizeMode = .exact
            let request = manager.requestImage(for:asset,targetSize:CGSize(width:1200,height:1200),contentMode:.aspectFit,options:options) { value, info in
                if (info?[PHImageResultIsDegradedKey] as? Bool) == true { return }
                result = value; semaphore.signal()
            }
            try wait(semaphore,token:token) { manager.cancelImageRequest(request) }
            guard let result else { throw RecapError(message:"This video's preview could not be loaded.") }; image = result
        }
        try token.check()
        guard let jpeg = image.jpegData(compressionQuality:0.88) else { throw RecapError(message:"The preview could not be saved.") }
        try jpeg.write(to:url,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        data["previewPath"] = url.absoluteString
        return data
    }
    static func video(_ asset: PHAsset, token: WorkToken) throws -> AVAsset {
        let options = PHVideoRequestOptions(); options.isNetworkAccessAllowed = true; options.deliveryMode = .highQualityFormat; options.version = .current
        let semaphore = DispatchSemaphore(value:0); var result: AVAsset?; var failure: Error?
        let request = manager.requestAVAsset(forVideo:asset,options:options) { value, _, info in result=value;failure=info?[PHImageErrorKey] as? Error;semaphore.signal() }
        try wait(semaphore,token:token,timeout:180) { manager.cancelImageRequest(request) }
        if let failure { throw failure }; guard let result else { throw RecapError(message:"This video could not download. Check your connection and try again.") }; return result
    }
    static func localFile(_ path: String, inFolder name: String) throws -> URL {
        guard let url = URL(string:path), url.isFileURL else { throw RecapError(message:"Choose the file again.") }
        let root = try folder(name).standardizedFileURL.resolvingSymlinksInPath().path + "/"
        let resolved = url.standardizedFileURL.resolvingSymlinksInPath()
        guard resolved.path.hasPrefix(root), FileManager.default.fileExists(atPath:resolved.path) else { throw RecapError(message:"This file is no longer available. Choose it again.") }
        return resolved
    }
}
