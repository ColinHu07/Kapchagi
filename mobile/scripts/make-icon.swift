import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
let destination = URL(fileURLWithPath: CommandLine.arguments[1])
let context = CGContext(data:nil,width:1024,height:1024,bitsPerComponent:8,bytesPerRow:4096,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
context.setFillColor(CGColor(red:0.953,green:0.929,blue:0.867,alpha:1))
context.fill(CGRect(x:0,y:0,width:1024,height:1024))
context.setStrokeColor(CGColor(red:0.502,green:0.337,blue:0.239,alpha:1))
context.setLineWidth(54);context.setLineCap(.round);context.setLineJoin(.round)
context.move(to:CGPoint(x:376,y:237))
context.addCurve(to:CGPoint(x:464,y:800),control1:CGPoint(x:414,y:436),control2:CGPoint(x:450,y:647))
context.strokePath()
context.move(to:CGPoint(x:666,y:655))
context.addCurve(to:CGPoint(x:422,y:437),control1:CGPoint(x:578,y:560),control2:CGPoint(x:504,y:481))
context.addCurve(to:CGPoint(x:642,y:240),control1:CGPoint(x:508,y:405),control2:CGPoint(x:557,y:289))
context.strokePath()
let output=CGImageDestinationCreateWithURL(destination as CFURL,UTType.png.identifier as CFString,1,nil)!
CGImageDestinationAddImage(output,context.makeImage()!,nil)
guard CGImageDestinationFinalize(output) else{fatalError("Could not write the app icon")}
