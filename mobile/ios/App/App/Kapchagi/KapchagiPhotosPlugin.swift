import Capacitor
import Photos
import UIKit
import UniformTypeIdentifiers
import PhotosUI

@objc(KapchagiPhotosPlugin)
public class KapchagiPhotosPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    public let identifier = "KapchagiPhotosPlugin"
    public let jsName = "KapchagiPhotos"
    public let pluginMethods: [CAPPluginMethod] = ["authorization","requestAuthorization","openSettings","scan","analyze","prepare","pickPhotos","places","chooseMusic","render","cancel","saveVideo","shareVideo","saveDraft","loadDraft"].map { CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise) }
    private let queue = DispatchQueue(label:"com.kapchagi.photos",qos:.userInitiated)
    private let workLock = NSLock()
    private var work: WorkToken?
    private var musicCall: CAPPluginCall?
    private var photoCall: CAPPluginCall?
    private func startWork() -> WorkToken { workLock.lock();defer{workLock.unlock()};let value=WorkToken();work=value;return value }
    private func reject(_ call: CAPPluginCall, _ error: Error, token: WorkToken? = nil) { call.reject(token?.cancelled == true ? "Cancelled." : error.localizedDescription, token?.cancelled == true ? "CANCELLED" : "PHOTO_ERROR") }
    @objc func authorization(_ call: CAPPluginCall) { call.resolve(["status":PhotoLibrary.status()]) }
    @objc func requestAuthorization(_ call: CAPPluginCall) {
        DispatchQueue.main.async { PHPhotoLibrary.requestAuthorization(for:.readWrite) { _ in call.resolve(["status":PhotoLibrary.status()]) } }
    }
    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async { guard let url=URL(string:UIApplication.openSettingsURLString) else {call.reject("Settings could not open.");return};UIApplication.shared.open(url);call.resolve() }
    }
    @objc func cancel(_ call: CAPPluginCall) { workLock.lock();work?.cancel();workLock.unlock();call.resolve() }
    @objc func scan(_ call: CAPPluginCall) {
        let token=startWork()
        queue.async {
            do {
                guard PhotoLibrary.authorized() else { throw RecapError(message:"Allow photo access in Settings.") }
                let parser=ISO8601DateFormatter();parser.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
                guard let start=parser.date(from:call.getString("start") ?? ""),let end=parser.date(from:call.getString("end") ?? ""),start<=end else { throw RecapError(message:"The date range is invalid.") }
                let options=PHFetchOptions();options.predicate=NSPredicate(format:"creationDate >= %@ AND creationDate <= %@",start as NSDate,end as NSDate);options.sortDescriptors=[NSSortDescriptor(key:"creationDate",ascending:true)];options.includeHiddenAssets=false;options.includeAllBurstAssets=true
                let result=PHAsset.fetchAssets(with:options);let offset=max(0,call.getInt("offset") ?? 0);let endIndex=min(result.count,offset+min(500,max(1,call.getInt("limit") ?? 500)))
                var assets:[[String:Any]]=[]
                if offset<endIndex { for index in offset..<endIndex {try token.check();let asset=result.object(at:index);if PhotoLibrary.eligible(asset){assets.append(PhotoLibrary.metadata(asset))}} }
                call.resolve(["assets":assets,"total":result.count,"nextOffset":endIndex<result.count ? endIndex as Any : NSNull(),"status":PhotoLibrary.status()])
            } catch { self.reject(call,error,token:token) }
        }
    }
    @objc func analyze(_ call: CAPPluginCall) {
        let token = startWork()
        let ids = Array((call.getArray("ids", String.self) ?? []).prefix(12))
        let completed = max(0, call.getInt("completed") ?? 0)
        let total = max(1, call.getInt("total") ?? ids.count)
        DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = true }
        queue.async {
            defer { DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = false } }
            var assets: [[String: Any]] = []
            var failed = 0
            do {
                guard PhotoLibrary.authorized() else { throw RecapError(message: "Allow photo access in Settings.") }
                for (index, id) in ids.enumerated() {
                    try token.check()
                    self.notifyListeners("progress", data: ["message": "Reviewing photos \(completed + index + 1) of \(total)", "percent": 5 + Int(Double(completed + index) / Double(total) * 75)])
                    do {
                        try autoreleasepool {
                            let asset = try PhotoLibrary.asset(id)
                            if let analysis = try PhotoVisualLibrary.analyze(asset, token: token) {
                                var data = PhotoLibrary.metadata(asset)
                                data["visual"] = try PhotoVisualLibrary.json(analysis)
                                assets.append(data)
                            }
                        }
                    } catch { if token.cancelled { throw error }; failed += 1 }
                }
                call.resolve(["assets": assets, "failed": failed])
            } catch { self.reject(call, error, token: token) }
        }
    }
    @objc func prepare(_ call: CAPPluginCall) {
        let token = startWork()
        let ids = Array((call.getArray("ids", String.self) ?? []).prefix(180))
        let avoidIDs = Array((call.getArray("avoidIds", String.self) ?? []).prefix(180))
        let deduplicate = call.getBool("deduplicate") ?? false
        queue.async {
            var results: [[String: Any]] = []
            var skipped = 0; var failed = 0; var duplicates = 0
            do {
                guard PhotoLibrary.authorized() else { throw RecapError(message: "Allow photo access in Settings.") }
                var chosen = avoidIDs.compactMap { try? PhotoLibrary.asset($0) }.compactMap { PhotoVisualLibrary.datedFeature($0) }
                for id in ids {
                    try token.check()
                    do {
                        try autoreleasepool {
                            let asset = try PhotoLibrary.asset(id)
                            if deduplicate {
                                if try PhotoVisualLibrary.isDuplicate(asset, of: chosen, token: token) { duplicates += 1; return }
                            }
                            if let result = try PhotoLibrary.prepare(asset, token: token, manual: call.getBool("manual") ?? false) {
                                results.append(result)
                                if let feature = PhotoVisualLibrary.datedFeature(asset) { chosen.append(feature) }
                            }
                            else { skipped += 1 }
                        }
                    } catch { if token.cancelled { throw error }; failed += 1 }
                }
                call.resolve(["assets": results, "skipped": skipped, "failed": failed, "duplicates": duplicates])
            } catch { self.reject(call, error, token: token) }
        }
    }
    @objc func places(_ call: CAPPluginCall) {
        let token = startWork(); let ids = call.getArray("ids", String.self) ?? []
        queue.async {
            do { call.resolve(["assets":try PhotoLibrary.places(ids,token:token)]) }
            catch { self.reject(call,error,token:token) }
        }
    }
    @objc func pickPhotos(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.photoCall == nil, let controller = self.bridge?.viewController else { call.reject("Finish choosing photos first."); return }
            self.photoCall = call
            var configuration = PHPickerConfiguration(photoLibrary:.shared())
            configuration.filter = .any(of:[.images,.videos])
            configuration.selectionLimit = min(180,max(1,call.getInt("limit") ?? 50))
            configuration.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration:configuration); picker.delegate = self
            controller.present(picker,animated:true)
        }
    }
    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated:true)
        guard let call = photoCall else { return }; photoCall = nil
        guard !results.isEmpty else { call.reject("Cancelled.","CANCELLED"); return }
        let token = startWork(); let excluded = Set(call.getArray("excludeIds", String.self) ?? [])
        queue.async {
            var assets: [[String:Any]] = []; var skipped = 0; var failed = 0; var seen = excluded
            let start = Calendar.current.date(from:DateComponents(year:2026,month:1,day:1))!
            do {
                for result in results {
                    try token.check()
                    guard let id = result.assetIdentifier else { failed += 1; continue }
                    guard seen.insert(id).inserted else { continue }
                    do {
                        let asset = try PhotoLibrary.asset(id)
                        guard let date = asset.creationDate, date >= start, date <= Date(), PhotoLibrary.eligible(asset) else { skipped += 1; continue }
                        if let prepared = try PhotoLibrary.prepare(asset,token:token,manual:true) { assets.append(prepared) }
                        else { skipped += 1 }
                    } catch { try token.check(); failed += 1 }
                }
                call.resolve(["assets":assets,"skipped":skipped,"failed":failed])
            } catch { self.reject(call,error,token:token) }
        }
    }
    @objc func chooseMusic(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.musicCall == nil else {call.reject("Finish choosing your song first.");return}
            self.musicCall=call
            let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.audio],asCopy:true);picker.delegate=self;picker.allowsMultipleSelection=false
            self.bridge?.viewController?.present(picker,animated:true)
        }
    }
    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {musicCall?.reject("Cancelled.","CANCELLED");musicCall=nil}
    public func documentPicker(_ controller: UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
        guard let call=musicCall else{return};musicCall=nil
        guard let source=urls.first else {call.reject("No song selected.");return}
        queue.async {
            let scoped=source.startAccessingSecurityScopedResource();defer{if scoped{source.stopAccessingSecurityScopedResource()}}
            do {
                let size=try source.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
                guard size<=80*1024*1024 else{throw RecapError(message:"Choose a song smaller than 80 MB.")}
                let destination=try PhotoLibrary.folder("music").appendingPathComponent(UUID().uuidString).appendingPathExtension(source.pathExtension)
                try FileManager.default.copyItem(at:source,to:destination)
                call.resolve(["path":destination.absoluteString,"name":source.deletingPathExtension().lastPathComponent])
            }catch{self.reject(call,error)}
        }
    }
    @objc func render(_ call: CAPPluginCall) {
        let token=startWork()
        DispatchQueue.main.async {UIApplication.shared.isIdleTimerDisabled=true}
        queue.async {
            defer{DispatchQueue.main.async{UIApplication.shared.isIdleTimerDisabled=false}}
            do {
                let scenes=call.getArray("scenes",JSObject.self) ?? []
                let renderer=RecapRenderer(token:token) { message,percent in self.notifyListeners("progress",data:["message":message,"percent":percent]) }
                let output=try renderer.render(scenes:scenes,seconds:min(90,max(3,call.getDouble("seconds") ?? 30)),portrait:call.getBool("portrait") ?? true,musicPath:call.getString("musicPath"))
                call.resolve(["path":output.0.absoluteString,"duration":output.1])
            }catch{self.reject(call,error,token:token)}
        }
    }
    @objc func saveVideo(_ call: CAPPluginCall) {
        do {
            let url=try PhotoLibrary.localFile(call.getString("path") ?? "",inFolder:"exports")
            PHPhotoLibrary.requestAuthorization(for:.addOnly) { status in
                guard status == .authorized || status == .limited else {call.reject("Allow saving photos in Settings, or use Share video.");return}
                PHPhotoLibrary.shared().performChanges({PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL:url)}) {success,error in if success{call.resolve()}else{call.reject(error?.localizedDescription ?? "The video could not be saved.")} }
            }
        }catch{reject(call,error)}
    }
    @objc func shareVideo(_ call: CAPPluginCall) {
        do {
            let url=try PhotoLibrary.localFile(call.getString("path") ?? "",inFolder:"exports")
            DispatchQueue.main.async {
                let controller=UIActivityViewController(activityItems:[url],applicationActivities:nil)
                if let view=self.bridge?.viewController?.view{controller.popoverPresentationController?.sourceView=view;controller.popoverPresentationController?.sourceRect=CGRect(x:view.bounds.midX,y:view.bounds.midY,width:1,height:1)}
                controller.completionWithItemsHandler={_,_,_,error in if let error{call.reject(error.localizedDescription)}else{call.resolve()}}
                self.bridge?.viewController?.present(controller,animated:true)
            }
        }catch{reject(call,error)}
    }
    @objc func saveDraft(_ call: CAPPluginCall) {
        queue.async {do{guard let draft=call.getObject("draft"),JSONSerialization.isValidJSONObject(draft) else{throw RecapError(message:"The draft could not be saved.")};let data=try JSONSerialization.data(withJSONObject:draft);guard data.count<2_000_000 else{throw RecapError(message:"This draft is too large.")};try data.write(to:PhotoLibrary.support.appendingPathComponent("draft.json"),options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication]);call.resolve()}catch{self.reject(call,error)}}
    }
    @objc func loadDraft(_ call: CAPPluginCall) {
        queue.async {do{let url=PhotoLibrary.support.appendingPathComponent("draft.json");guard FileManager.default.fileExists(atPath:url.path)else{call.resolve();return};let value=try JSONSerialization.jsonObject(with:Data(contentsOf:url));call.resolve(["draft":value])}catch{self.reject(call,error)}}
    }
}
