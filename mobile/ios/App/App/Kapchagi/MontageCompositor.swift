import Foundation
import CoreGraphics
import CoreImage

/// Shared by the phone renderer and the macOS visual test/export harness.
/// Source frames are opaque and already cropped; only motion is applied here.
final class MontageCompositor {
    private let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
    private let effects = CIContext(options: [.cacheIntermediates: false])

    func compose(from: CGImage, to: CGImage, kind: MontageTransitionKind, progress: Double, direction: Double = 1) throws -> CGImage {
        let p = min(1, max(0, progress))
        if p <= 0 { return from }
        if p >= 1 || kind == .cut { return to }
        guard from.width == to.width, from.height == to.height,
              let ctx = CGContext(data: nil, width: from.width, height: from.height, bitsPerComponent: 8,
                                  bytesPerRow: from.width*4, space: colorSpace,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
            throw NSError(domain: "KapchagiTransition", code: 1, userInfo: [NSLocalizedDescriptionKey: "A transition frame could not be created."])
        }
        let bounds = CGRect(x: 0, y: 0, width: from.width, height: from.height)
        let w = bounds.width, h = bounds.height
        let sign: CGFloat = direction < 0 ? -1 : 1
        ctx.interpolationQuality = .high
        func ease(_ value: Double) -> CGFloat {
            let t = min(1, max(0, value))
            return CGFloat(t*t*(3-2*t))
        }
        func draw(_ image: CGImage, scale: CGFloat = 1, alpha: CGFloat = 1, dx: CGFloat = 0, dy: CGFloat = 0) {
            ctx.saveGState(); ctx.setAlpha(alpha)
            ctx.translateBy(x: w/2+dx, y: h/2+dy); ctx.scaleBy(x: scale, y: scale)
            ctx.draw(image, in: CGRect(x: -w/2, y: -h/2, width: w, height: h))
            ctx.restoreGState()
        }
        func panel(_ image: CGImage, area: CGRect, dx: CGFloat, dy: CGFloat) {
            ctx.saveGState(); ctx.translateBy(x: dx, y: dy); ctx.clip(to: area)
            ctx.draw(image, in: bounds); ctx.restoreGState()
        }
        let t = ease(p)
        switch kind {
        case .whip:
            // Two abutting frames move as one continuous strip. Overscan removes
            // subpixel seams before the directional shutter blur is applied.
            let overscan = 1+0.012*CGFloat(sin(p * .pi))
            draw(from, scale: overscan, dx: -sign*w*t)
            draw(to, scale: overscan, dx: sign*w*(1-t))
        case .zoom:
            draw(from, scale: 1+0.35*t)
            draw(to, scale: 1+0.24*(1-t), alpha: ease((p-0.20)/0.60))
        case .split:
            draw(to)
            for row in 0..<3 {
                let fraction = ease((p-Double(row)*0.075)/0.85)
                let rowSign = row%2 == 0 ? sign : -sign
                let area = CGRect(x: 0, y: CGFloat(row)*h/3, width: w, height: h/3+0.5)
                panel(from, area: area, dx: rowSign*(w+2)*fraction, dy: 0)
            }
        case .gridIn, .gridOut:
            draw(kind == .gridIn ? from : to)
            let moving = kind == .gridIn ? to : from
            for tile in 0..<4 {
                let x = CGFloat(tile%2), y = CGFloat(tile/2)
                let fraction = ease((p-Double(tile)*0.035)/0.895)
                let displacement = kind == .gridIn ? 1-fraction : fraction
                let area = CGRect(x: x*w/2, y: y*h/2, width: w/2+0.5, height: h/2+0.5)
                panel(moving, area: area, dx: (x == 0 ? -1 : 1)*(w/2+2)*displacement,
                      dy: (y == 0 ? -1 : 1)*(h/2+2)*displacement)
            }
        case .cut: break
        }
        guard let frame = ctx.makeImage() else {
            throw NSError(domain: "KapchagiTransition", code: 2, userInfo: [NSLocalizedDescriptionKey: "A transition image could not be completed."])
        }
        // Blur peaks while motion is fastest, and disappears at both endpoints.
        let energy = sin(p * .pi)
        let filterName: String
        var parameters: [String: Any]
        switch kind {
        case .whip:
            filterName = "CIMotionBlur"
            parameters = [kCIInputRadiusKey: Double(w)*0.021*energy, kCIInputAngleKey: 0]
        case .zoom:
            filterName = "CIZoomBlur"
            parameters = [kCIInputAmountKey: 9*energy, kCIInputCenterKey: CIVector(x: w/2, y: h/2)]
        default: return frame
        }
        parameters[kCIInputImageKey] = CIImage(cgImage: frame).clampedToExtent()
        guard let filtered = CIFilter(name: filterName, parameters: parameters)?.outputImage,
              let output = effects.createCGImage(filtered.cropped(to: bounds), from: bounds, format: .RGBA8, colorSpace: colorSpace) else {
            throw NSError(domain: "KapchagiTransition", code: 3, userInfo: [NSLocalizedDescriptionKey: "The motion effect could not be rendered."])
        }
        return output
    }
}
