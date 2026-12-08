import Capacitor
import UIKit
import ImageIO

class KapchagiViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(KapchagiPhotosPlugin())
        view.backgroundColor = UIColor(red:0.953,green:0.929,blue:0.867,alpha:1)
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        webView?.isOpaque = false
        webView?.backgroundColor = view.backgroundColor
        #if DEBUG
        // Run on a physical device without reading the user's photo library.
        // This is invoked only by the explicit developer launch argument.
        if CommandLine.arguments.contains("--check-vision") {
            DispatchQueue.global(qos: .userInitiated).async {
                var report: [String: Any] = [:]
                do {
                    for name in ["coast", "picnic"] {
                        guard let url = Bundle.main.url(forResource: name, withExtension: "webp", subdirectory: "public/sample"),
                              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                              let cg = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw RecapError(message:"Sample is missing.") }
                        let input = try PhotoVisualLibrary.normalizedImage(UIImage(cgImage: cg))
                        report[name] = try PhotoVisualLibrary.json(VisualAnalysis.inspect(input, check: {}).0)
                    }
                    let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.preferredRange = .standard; format.opaque = true
                    let paper = UIGraphicsImageRenderer(size: CGSize(width: 900, height: 1200), format: format).image { output in
                        UIColor.white.setFill(); output.fill(CGRect(x: 0, y: 0, width: 900, height: 1200))
                        for i in 0..<24 {
                            let text = i == 0 ? "BIOLOGY TEST - NAME: ______" : "\(i). Explain your answer and show your work."
                            (text as NSString).draw(at: CGPoint(x: 45, y: 30 + i * 43), withAttributes: [.font: UIFont.systemFont(ofSize: 25), .foregroundColor: UIColor.black])
                        }
                    }
                    report["testPaper"] = try PhotoVisualLibrary.json(VisualAnalysis.inspect(PhotoVisualLibrary.normalizedImage(paper), check: {}).0)
                } catch { report["error"] = error.localizedDescription }
                if let data = try? JSONSerialization.data(withJSONObject: report) {
                    try? data.write(to: PhotoLibrary.support.appendingPathComponent("vision-check.json"), options: .atomic)
                }
            }
        }
        #endif
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }
}
