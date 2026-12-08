import AppKit
import ImageIO
import UniformTypeIdentifiers
import Foundation
let root=URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
for (name,date,camera) in [("january","2026:01:15 12:00:00",true),("march","2026:03:22 12:00:00",true),("june","2026:06:11 12:00:00",true),("september","2026:09:09 12:00:00",true),("november","2026:11:20 12:00:00",true),("old","2025:04:20 12:00:00",true),("Screenshot","2026:06:12 12:00:00",false),("download-no-camera","2026:06:13 12:00:00",false)] {
 let image=NSImage(size:NSSize(width:1600,height:1000));image.lockFocus()
 NSColor(calibratedRed:0.74,green:0.84,blue:0.85,alpha:1).setFill();NSRect(x:0,y:0,width:1600,height:1000).fill()
 NSColor(calibratedRed:0.32,green:0.48,blue:0.39,alpha:1).setFill()
 let path=NSBezierPath();path.move(to:NSPoint(x:0,y:0));path.line(to:NSPoint(x:0,y:400));path.line(to:NSPoint(x:500,y:750));path.line(to:NSPoint(x:950,y:250));path.line(to:NSPoint(x:1600,y:650));path.line(to:NSPoint(x:1600,y:0));path.close();path.fill()
 let text=NSAttributedString(string:"Kapchagi test · "+name,attributes:[.font:NSFont.systemFont(ofSize:54),.foregroundColor:NSColor.white]);text.draw(at:NSPoint(x:80,y:80));image.unlockFocus()
 var rect=NSRect(x:0,y:0,width:1600,height:1000);let cg=image.cgImage(forProposedRect:&rect,context:nil,hints:nil)!
 let destination=CGImageDestinationCreateWithURL(root.appendingPathComponent(name+".jpg") as CFURL,UTType.jpeg.identifier as CFString,1,nil)!
 var tiff:[CFString:Any]=[kCGImagePropertyTIFFDateTime:date]
 if camera{tiff[kCGImagePropertyTIFFMake]="Kapchagi Test";tiff[kCGImagePropertyTIFFModel]="Synthetic Camera"}
 let properties:[CFString:Any]=[kCGImagePropertyTIFFDictionary:tiff,kCGImagePropertyExifDictionary:[kCGImagePropertyExifDateTimeOriginal:date,kCGImagePropertyExifDateTimeDigitized:date]]
 CGImageDestinationAddImage(destination,cg,properties as CFDictionary);CGImageDestinationFinalize(destination)
}
print("Created 8 synthetic fixtures")
for (name,date) in [("coast","2026:02:15 12:00:00"),("picnic","2026:08:15 12:00:00")] {
 let source=CGImageSourceCreateWithURL(URL(fileURLWithPath:"public/sample/"+name+".webp") as CFURL,nil)!
 let cg=CGImageSourceCreateImageAtIndex(source,0,nil)!
 let destination=CGImageDestinationCreateWithURL(root.appendingPathComponent("real-"+name+".jpg") as CFURL,UTType.jpeg.identifier as CFString,1,nil)!
 let properties:[CFString:Any]=[kCGImagePropertyTIFFDictionary:[kCGImagePropertyTIFFMake:"Kapchagi Test",kCGImagePropertyTIFFModel:"Fixture",kCGImagePropertyTIFFDateTime:date],kCGImagePropertyExifDictionary:[kCGImagePropertyExifDateTimeOriginal:date,kCGImagePropertyExifDateTimeDigitized:date]]
 CGImageDestinationAddImage(destination,cg,properties as CFDictionary);CGImageDestinationFinalize(destination)
}
let document=NSImage(size:NSSize(width:900,height:1200));document.lockFocus()
NSColor.white.setFill();NSRect(x:0,y:0,width:900,height:1200).fill()
for i in 0..<24 {
 let text=i==0 ? "BIOLOGY TEST - NAME: __________" : "\(i). Explain your answer and show your work."
 (text as NSString).draw(at:NSPoint(x:45,y:1140-i*43),withAttributes:[.font:NSFont.systemFont(ofSize:25),.foregroundColor:NSColor.black])
}
document.unlockFocus()
var documentRect=NSRect(x:0,y:0,width:900,height:1200)
let documentCG=document.cgImage(forProposedRect:&documentRect,context:nil,hints:nil)!
let destination=CGImageDestinationCreateWithURL(root.appendingPathComponent("camera-test-paper.jpg") as CFURL,UTType.jpeg.identifier as CFString,1,nil)!
CGImageDestinationAddImage(destination,documentCG,[kCGImagePropertyTIFFDictionary:[kCGImagePropertyTIFFMake:"Kapchagi Test",kCGImagePropertyTIFFModel:"Fixture"],kCGImagePropertyExifDictionary:[kCGImagePropertyExifDateTimeOriginal:"2026:10:15 12:00:00"]] as CFDictionary);CGImageDestinationFinalize(destination)
print("Created 2 real-photo samples and a camera-metadata test paper")
