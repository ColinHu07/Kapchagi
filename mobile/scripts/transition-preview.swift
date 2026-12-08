// Visual QA: render the exact production compositor against supplied local frames.
// Compile alongside MontageTimeline.swift and MontageCompositor.swift.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

@main struct TransitionPreview {
    static func main() throws {
        let folder = URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
        func load(_ index:Int) -> CGImage {
            let url=folder.appendingPathComponent(String(format:"source-%02d.png",index))
            let source=CGImageSourceCreateWithURL(url as CFURL,nil)!
            return CGImageSourceCreateImageAtIndex(source,0,nil)!
        }
        let photos=[1,2,3,6,7,8,9,10].map(load)
        let w=photos[0].width,h=photos[0].height
        let ctx=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:w*4,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        ctx.setFillColor(CGColor(gray:0,alpha:1));ctx.fill(CGRect(x:0,y:0,width:w,height:h))
        for index in 0..<4 {
            ctx.draw(photos[index+3],in:CGRect(x:(index%2)*w/2+2,y:(index/2)*h/2+2,width:w/2-4,height:h/2-4))
        }
        let grid=ctx.makeImage()!
        let scenes=[photos[0],photos[1],photos[2],photos[3],grid,photos[6],photos[7]]
        let transitions:[MontageTransitionKind]=[.zoom,.whip,.split,.gridIn,.gridOut,.zoom]
        let compositor=MontageCompositor()
        let outputContext=CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:w*4,space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        var manifest="",number=0
        func save(_ image:CGImage,duration:Double) {
            let name=String(format:"frame-%04d.png",number);number+=1
            let destination=CGImageDestinationCreateWithURL(folder.appendingPathComponent(name) as CFURL,UTType.png.identifier as CFString,1,nil)!
            // Keep bit depth/pixel format constant, including exact endpoint frames.
            outputContext.draw(image,in:CGRect(x:0,y:0,width:w,height:h))
            CGImageDestinationAddImage(destination,outputContext.makeImage()!,nil);precondition(CGImageDestinationFinalize(destination))
            manifest += "file '\(name)'\nduration \(duration)\n"
        }
        for (index,scene) in scenes.enumerated() {
            save(scene,duration:2.0)
            if index<transitions.count {
                for frame in 1...12 {
                    let image=try compositor.compose(from:scene,to:scenes[index+1],kind:transitions[index],progress:Double(frame)/12,direction:index%2==0 ? 1:-1)
                    save(image,duration:1.0/30.0)
                }
            }
        }
        // concat needs a repeated last entry to honor its final duration.
        manifest += "file '\(String(format:"frame-%04d.png",number-1))'\n"
        try manifest.write(to:folder.appendingPathComponent("frames.txt"),atomically:true,encoding:.utf8)
        print("Rendered \(number) preview images with production transition effects.")
    }
}
