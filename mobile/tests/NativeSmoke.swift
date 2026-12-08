// Simulator-only integration harness. Never included in the Kapchagi app target.
import UIKit
import Photos
import ImageIO
import UniformTypeIdentifiers

@main final class NativeSmoke: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = UIViewController(); window.makeKeyAndVisible(); self.window = window
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { _ in
            DispatchQueue.global(qos: .userInitiated).async { self.run() }
        }
        return true
    }
    func run() {
        let report = PhotoLibrary.support.appendingPathComponent("smoke.json")
        var created: [String] = []
        do {
            guard PhotoLibrary.authorized() else { throw RecapError(message:"Grant Photos to the simulator harness before running.") }
            let folder = try PhotoLibrary.folder("fixtures")
            var urls: [URL] = []
            for i in 0..<102 {
                let format = UIGraphicsImageRendererFormat(); format.scale = 1
                let image = UIGraphicsImageRenderer(size:CGSize(width:900,height:1200),format:format).image { ctx in
                    UIColor(hue:CGFloat(i)/102,saturation:0.65,brightness:0.8,alpha:1).setFill();ctx.fill(CGRect(x:0,y:0,width:900,height:1200))
                    ("FRAME \(i + 1)" as NSString).draw(at:CGPoint(x:150,y:550),withAttributes:[.font:UIFont.systemFont(ofSize:85,weight:.bold),.foregroundColor:UIColor.white])
                }
                let url=folder.appendingPathComponent("smoke-\(i).jpg")
                let destination=CGImageDestinationCreateWithURL(url as CFURL,UTType.jpeg.identifier as CFString,1,nil)!
                CGImageDestinationAddImage(destination,image.cgImage!, i == 0 ? nil : [kCGImagePropertyTIFFDictionary:[kCGImagePropertyTIFFMake:"Kapchagi Test",kCGImagePropertyTIFFModel:"Synthetic"]] as CFDictionary)
                guard CGImageDestinationFinalize(destination) else { throw RecapError(message:"Fixture write failed") }
                urls.append(url)
            }
            try PHPhotoLibrary.shared().performChangesAndWait {
                for (i,url) in urls.enumerated() {
                    let request=PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL:url)!
                    request.creationDate=Date(timeIntervalSince1970:1767272400+Double(i)*86400)
                    created.append(request.placeholderForCreatedAsset!.localIdentifier)
                }
            }
            let first = try PhotoLibrary.asset(created[0])
            guard try PhotoLibrary.prepare(first,token:WorkToken(),manual:true) != nil else { throw RecapError(message:"Manual camera-metadata override failed") }
            guard try PhotoLibrary.prepare(first,token:WorkToken()) == nil else { throw RecapError(message:"Manual cache leaked into automatic selection") }
            let scenes=created.enumerated().map { i,id -> [String:Any] in
                ["id":id,"caption":"\(i+1)","cropX":50,"cropY":50,"manual":i==0,
                 "stampTitle":["Oregon","San Francisco","New York"][i/34],"stampDate":["Jan 1 – Feb 3","Feb 4 – Mar 9","Mar 10 – Apr 12"][i/34],"stampKey":"trip-\(i/34)"]
            }
            let renderer=RecapRenderer(token:WorkToken()) { _,percent in
                if percent % 20 == 0 { NSLog("Smoke render %d%%",percent) }
            }
            let (url,duration)=try renderer.render(scenes:scenes,seconds:60,portrait:true,musicPath:nil)
            let data: [String:Any] = ["success":true,"photos":created.count,"duration":duration,"path":url.path]
            try JSONSerialization.data(withJSONObject:data).write(to:report,options:.atomic)
        } catch {
            try? JSONSerialization.data(withJSONObject:["success":false,"error":error.localizedDescription]).write(to:report,options:.atomic)
        }
        // Only delete fixtures created by this isolated harness, never other library assets.
        if !created.isEmpty {
            try? PHPhotoLibrary.shared().performChangesAndWait {
                PHAssetChangeRequest.deleteAssets(PHAsset.fetchAssets(withLocalIdentifiers:created,options:nil))
            }
        }
    }
}
