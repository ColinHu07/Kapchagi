import Foundation
import CoreGraphics

@main struct TransitionTests {
    static func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
        precondition(condition(), message)
    }
    static func picture(_ width: Int, _ height: Int, red: Bool, marked: Bool = false) -> CGImage {
        let context = CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:width*4,
                                space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.setFillColor(CGColor(red:red ? 1:0,green:0,blue:red ? 0:1,alpha:1))
        context.fill(CGRect(x:0,y:0,width:width,height:height))
        if marked {
            context.setFillColor(CGColor(red:0,green:1,blue:0,alpha:1))
            context.fill(CGRect(x:0,y:0,width:width/3,height:height/4))
        }
        return context.makeImage()!
    }
    static func bytes(_ image: CGImage) -> [UInt8] {
        let context = CGContext(data:nil,width:image.width,height:image.height,bitsPerComponent:8,bytesPerRow:image.width*4,
                                space:CGColorSpace(name:CGColorSpace.sRGB)!,bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        context.draw(image,in:CGRect(x:0,y:0,width:image.width,height:image.height))
        return Array(UnsafeBufferPointer(start:context.data!.assumingMemoryBound(to:UInt8.self),count:image.width*image.height*4))
    }
    static func main() throws {
        let compositor = MontageCompositor()
        var checked = 0
        for (width,height) in [(80,120),(120,80)] {
            let a = picture(width,height,red:true), b = picture(width,height,red:false)
            let marked = picture(width,height,red:false,marked:true)
            for kind in MontageTransitionKind.allCases where kind != .cut {
                for direction in [-1.0,1.0] {
                    let first = try compositor.compose(from:a,to:b,kind:kind,progress:0,direction:direction)
                    let last = try compositor.compose(from:a,to:b,kind:kind,progress:1,direction:direction)
                    expect(bytes(first)==bytes(a) && bytes(last)==bytes(b),"Transition endpoints must be exact")
                    for p in [0.1,0.3,0.5,0.7,0.9] {
                        let frame = try compositor.compose(from:a,to:b,kind:kind,progress:p,direction:direction)
                        expect(frame.width==width && frame.height==height,"Dimensions must remain stable")
                        let pixels = bytes(frame)
                        for index in stride(from:0,to:pixels.count,by:4) {
                            expect(Int(pixels[index])+Int(pixels[index+2])>180,"No empty/black seams during motion")
                        }
                        if p == 0.5 {
                            expect(pixels != bytes(a) && pixels != bytes(b),"The transition must show both scenes")
                        }
                        checked += 1
                    }
                    let almost = bytes(try compositor.compose(from:a,to:marked,kind:kind,progress:0.99999,direction:direction))
                    let target = bytes(marked)
                    let difference = zip(almost,target).enumerated().filter{$0.offset%4 != 3}.reduce(0){$0+abs(Int($1.element.0)-Int($1.element.1))}
                    expect(Double(difference)/Double(width*height*3)<1,"No orientation flip or jump as the effect ends")
                }
            }
        }
        expect(MontageTimeline.transitions(for:[]).isEmpty,"An empty library has no transitions")
        for count in [1,2,10,51,102,153] {
            let shots = MontageTimeline.make(videos:Array(repeating:false,count:count),seconds:60,pulse:0.5,phase:0.12)
            let transitions = MontageTimeline.transitions(for:shots)
            expect(transitions.count==max(0,shots.count-1),"Only adjacent shots transition")
            expect(shots.flatMap{$0.indices}==Array(0..<count),"All selected items must remain in order")
            for (index,transition) in transitions.enumerated() {
                expect(transition.duration>=0 && transition.duration<=(shots[index].end-shots[index].start)*0.42+0.00001,"Preserve photo hold time")
                expect(transition.duration<=(shots[index+1].end-shots[index+1].start)*0.42+0.00001,"Do not overwhelm the incoming shot")
                if transition.kind == .gridIn { expect(shots[index+1].indices.count==4,"Only animate a real grid into view") }
                if transition.kind == .gridOut { expect(shots[index].indices.count==4,"Only peel away a real grid") }
            }
        }
        let dense = MontageTimeline.make(videos:Array(repeating:false,count:102),seconds:60)
        let labels = (0..<102).map { "trip-\($0/8)" }
        let chapters = MontageTimeline.make(videos:Array(repeating:false,count:102),seconds:60,labels:labels)
        expect(chapters.allSatisfy { Set($0.indices.map{labels[$0]}).count==1 },"A grid must never mislabel photos from another trip")
        expect(chapters.flatMap{$0.indices}==Array(0..<102),"Trip boundaries must not drop photos")
        let manyManual = MontageTimeline.make(videos:Array(repeating:false,count:180),seconds:30,pulse:0.5,labels:(0..<180).map{String($0)})
        expect(manyManual.allSatisfy{$0.start>=0 && $0.end>$0.start},"Many manual picks must not create negative or empty shots")
        expect(manyManual.flatMap{$0.indices}==Array(0..<180) && manyManual.last!.end==30,"Manual picks must survive within the chosen duration")
        let kinds = Set(MontageTimeline.transitions(for:dense).map{$0.kind.rawValue})
        expect(kinds.count==MontageTransitionKind.allCases.count,"The recap should use every supported effect and plain cuts")
        print("Transitions passed: \(checked) intermediate frames, both orientations/directions, exact endpoints, orientation continuity, and six library sizes.")
    }
}
