// Render the home-screen film from explicitly selected recap previews.
// Usage: render-year <private-plan.json> | ffmpeg -f rawvideo -pixel_format rgba -video_size 1440x900 -framerate 24 -i - -vf crop=1320:600:60:150 ...
import AppKit
import ImageIO

struct Swap: Decodable { let slot: Int; let from: Int; let to: Int; let startFrame: Int; let endFrame: Int }
struct Plan: Decodable { let fps: Int; let frameCount: Int; let initial: [Int]; let events: [Swap]; let files: [String] }
let plan = try JSONDecoder().decode(Plan.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
let width = 1440, height = 900
let photos = plan.files.map { file -> CGImage in
    let source = CGImageSourceCreateWithURL(URL(fileURLWithPath:file) as CFURL,nil)!
    return CGImageSourceCreateImageAtIndex(source,0,nil)!
}
let two: [[CGFloat]] = [[60,0],[240,0],[300,60],[300,300],[240,360],[100,360],[100,500],[200,500],[200,440],[300,440],[300,600],[60,600],[0,540],[0,340],[60,280],[200,280],[200,100],[100,100],[100,180],[0,180],[0,60]]
let zero: [[CGFloat]] = [[60,0],[240,0],[300,60],[300,540],[240,600],[60,600],[0,540],[0,60]]
let six: [[CGFloat]] = [[60,0],[240,0],[300,60],[300,180],[200,180],[200,100],[100,100],[100,260],[240,260],[300,320],[300,540],[240,600],[60,600],[0,540],[0,60]]
let shapes = [two, zero, two, six]
// Each digit has eight non-overlapping tiles; every tile has its own photo.
let tiles: [CGRect] = [
    CGRect(x:0,y:0,width:100,height:200), CGRect(x:100,y:0,width:200,height:100),
    CGRect(x:200,y:100,width:100,height:160), CGRect(x:100,y:260,width:200,height:100),
    CGRect(x:0,y:200,width:100,height:200), CGRect(x:200,y:360,width:100,height:140),
    CGRect(x:0,y:400,width:100,height:200), CGRect(x:100,y:500,width:200,height:100)
]
let paths = shapes.enumerated().map { index, points -> CGPath in
    let path = CGMutablePath()
    for (i, point) in points.enumerated() {
        let p = CGPoint(x: 60 + CGFloat(index) * 340 + point[0], y: 750 - point[1])
        if i == 0 { path.move(to:p) } else { path.addLine(to:p) }
    }
    path.closeSubpath()
    if index == 1 { path.addRect(CGRect(x:500,y:250,width:100,height:400)) }
    if index == 3 { path.addRect(CGRect(x:1180,y:250,width:100,height:140)) }
    return path
}
let context = CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:width*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)!
context.interpolationQuality = .high
func drawPhoto(_ image: CGImage, rect: CGRect, phase: Double, alpha: Double, index: Int) {
    context.saveGState(); context.clip(to:rect); context.setAlpha(alpha)
    let scale = max(rect.width/CGFloat(image.width),rect.height/CGFloat(image.height)) * (1.09 + 0.025 * sin(phase * .pi * 2))
    let w = CGFloat(image.width)*scale, h = CGFloat(image.height)*scale
    let x = rect.midX-w/2 + sin(phase * .pi*2 + Double(index))*3
    let y = rect.midY-h/2 - max(0,h-rect.height)*0.12 + cos(phase * .pi*2)*3
    context.draw(image,in:CGRect(x:x,y:y,width:w,height:h)); context.restoreGState()
}
var active = plan.initial
var eventIndex = 0
for frame in 0..<plan.frameCount {
    autoreleasepool {
        while eventIndex < plan.events.count && frame >= plan.events[eventIndex].endFrame {
            let event = plan.events[eventIndex]
            precondition(active[event.slot] == event.from)
            active[event.slot] = event.to; eventIndex += 1
        }
        let event = eventIndex < plan.events.count ? plan.events[eventIndex] : nil
        let transitioning = event != nil && frame > event!.startFrame
        let visible = active + (transitioning ? [event!.to] : [])
        precondition(Set(visible).count == visible.count, "Duplicate photo in rendered frame")
        let phase = Double(frame) / Double(plan.frameCount)
        context.setFillColor(CGColor(red:243/255,green:237/255,blue:221/255,alpha:1))
        context.fill(CGRect(x:0,y:0,width:width,height:height))
        for digit in 0..<4 {
            context.saveGState(); context.addPath(paths[digit]); context.clip(using:.evenOdd)
            for (n,tile) in tiles.enumerated() {
                let slot = digit * tiles.count + n
                let rect = CGRect(x:60+CGFloat(digit)*340+tile.minX,y:750-tile.maxY,width:tile.width,height:tile.height)
                drawPhoto(photos[active[slot]],rect:rect,phase:phase,alpha:1,index:slot)
                if transitioning, let event = event, event.slot == slot {
                    let fade = Double(frame-event.startFrame)/Double(event.endFrame-event.startFrame)
                    let eased = fade*fade*(3-2*fade)
                    drawPhoto(photos[event.to],rect:rect,phase:phase,alpha:eased,index:slot)
                }
            }
            context.restoreGState()
        }
        FileHandle.standardOutput.write(Data(bytes:context.data!,count:width*height*4))
        if frame % (plan.fps * 5) == 0 { FileHandle.standardError.write(Data("Rendered \(frame/plan.fps)s / \(plan.frameCount/plan.fps)s\n".utf8)) }
    }
}
precondition(active == plan.initial, "Loop must finish on its initial photo arrangement")
