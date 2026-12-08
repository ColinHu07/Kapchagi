import Foundation
import Vision
import ImageIO
import CoreGraphics
import CoreText

@main struct VisionTests {
    static func expect(_ value: @autoclosure () -> Bool, _ message: String) {
        guard value() else { fatalError(message) }
    }
    static func image(_ path: String) throws -> CGImage {
        let source = CGImageSourceCreateWithURL(URL(fileURLWithPath:path) as CFURL,nil)!
        return CGImageSourceCreateImageAtIndex(source,0,nil)!
    }
    static func main() throws {
        let plain = VisualSignals(classifications:[:],faces:0,humans:0,smiles:0,aesthetic:0.2,utility:false,textCoverage:0,textRegions:0,color:0.1)
        var bottle=plain;bottle.classifications=["bottle":0.9];bottle.aesthetic=0.6
        expect(!VisualAnalysis.assessment(bottle).eligible,"A technically beautiful bottle must not qualify by aesthetics alone")
        var exam=plain;exam.classifications=["document":0.85];exam.aesthetic=0.4
        expect(VisualAnalysis.assessment(exam).reason=="document","Camera metadata does not rescue a test paper")
        var party=bottle;party.classifications=["bottle":0.8,"people":0.9,"celebration":0.7];party.humans=4;party.faces=3;party.smiles=2
        expect(VisualAnalysis.assessment(party).eligible,"A bottle at a party should not erase the people and event")
        expect(VisualAnalysis.assessment(party).facets.contains("Smiling faces"),"Visible smiles should contribute")
        var landscape=plain;landscape.classifications=["mountain":0.8];landscape.aesthetic=0.5;landscape.color=0.6
        expect(VisualAnalysis.assessment(landscape).eligible,"Scenery should not require faces")
        expect(!VisualAnalysis.assessment(plain).eligible,"Do not fill the recap with uninteresting images")
        var utility=plain;utility.utility=true;utility.aesthetic=0.7
        expect(!VisualAnalysis.assessment(utility).eligible,"Utility photos should be excluded")
        var prettyObject=plain;prettyObject.aesthetic=0.9;prettyObject.color=0.95
        expect(!VisualAnalysis.assessment(prettyObject).eligible,"Aesthetics and color alone cannot qualify a memory")
        var passive=prettyObject;passive.faces=1;passive.humans=1;passive.classifications=["people":0.95]
        expect(VisualAnalysis.assessment(passive).reason=="no-moment-cue","A passive solo portrait needs more than a detected face")
        var smile=passive;smile.smiles=1;smile.aesthetic=0.2
        expect(VisualAnalysis.assessment(smile).eligible,"A visible smile can qualify a solo moment")
        var lecture=plain;lecture.classifications=["classroom":0.9,"whiteboard":0.8,"people":0.95,"crowd":0.85];lecture.faces=8;lecture.humans=12;lecture.aesthetic=0.8;lecture.textCoverage=0.12;lecture.textRegions=12
        expect(VisualAnalysis.assessment(lecture).reason=="classroom-routine","Crowds and aesthetics must not rescue a lecture")
        var teacher=lecture;teacher.faces=1;teacher.humans=1;teacher.smiles=1
        expect(!VisualAnalysis.assessment(teacher).eligible,"One smiling presenter is not evidence of a fun group moment")
        var presenter=teacher;presenter.classifications=["classroom":0.9,"crowd":0.8,"people":0.9];presenter.textCoverage=0;presenter.textRegions=0
        expect(!VisualAnalysis.assessment(presenter).eligible,"A crowd label alone cannot turn one smiling presenter into a smiling group")
        var classroomFriends=lecture;classroomFriends.classifications=["classroom":0.7,"people":0.9];classroomFriends.faces=3;classroomFriends.humans=3;classroomFriends.smiles=2;classroomFriends.textCoverage=0;classroomFriends.textRegions=0
        expect(VisualAnalysis.assessment(classroomFriends).eligible,"Keep smiling friends even in a classroom")
        var graduation=lecture;graduation.classifications["graduation"]=0.85
        expect(VisualAnalysis.assessment(graduation).eligible,"School celebrations should survive classroom context")
        var football=plain;football.classifications=["football":0.8,"stadium":0.9,"people":0.9];football.humans=8;football.aesthetic=0.2
        expect(VisualAnalysis.assessment(football).eligible,"A football game does not need close-up faces or smiles")
        var footballObject=prettyObject;footballObject.classifications=["football":0.85,"ball":0.9,"sports_equipment":0.9]
        expect(!VisualAnalysis.assessment(footballObject).eligible,"A ball on its own is not a football game")
        var sceneryPortrait=passive;sceneryPortrait.classifications["mountain"]=0.8;sceneryPortrait.aesthetic=0.4
        expect(VisualAnalysis.assessment(sceneryPortrait).eligible,"A person at a memorable place does not need to smile")
        var desk=passive;desk.classifications["desk"]=0.8;desk.classifications["computer_monitor"]=0.7;desk.smiles=1
        expect(VisualAnalysis.assessment(desk).reason=="everyday-routine","Routine desk shots should not win on a face or incidental smile")
        var dressUp=plain;dressUp.classifications=["costume":0.9,"people":0.9];dressUp.humans=1;dressUp.aesthetic=0.2
        expect(VisualAnalysis.assessment(dressUp).eligible,"Dress-up moments can qualify without a visible smile")
        var instrument=prettyObject;instrument.classifications=["musical_instrument":0.9,"guitar":0.9]
        expect(!VisualAnalysis.assessment(instrument).eligible,"An instrument on its own is not a performance")
        var performance=plain;performance.classifications=["musical_instrument":0.8,"performance":0.8,"music":0.85,"people":0.9];performance.humans=2;performance.aesthetic=0.2
        expect(VisualAnalysis.assessment(performance).eligible,"Keep a live performance")
        var group=smile;group.humans=3;group.faces=3;group.smiles=0;group.aesthetic=0.4
        expect(VisualAnalysis.assessment(group).eligible,"Do not require every group photograph to have a detected smile")
        var utilityCrowd=lecture;utilityCrowd.classifications=["people":0.9,"crowd":0.9];utilityCrowd.utility=true;utilityCrowd.textCoverage=0
        expect(!VisualAnalysis.assessment(utilityCrowd).eligible,"People cannot bypass the utility-image filter")
        expect(VisualAnalysis.assessment(classroomFriends).score>VisualAnalysis.assessment(group).score,"Shared smiles should outrank a generic group")
        let supported=Set(try VNClassifyImageRequest().supportedIdentifiers())
        expect(Set(VisualAnalysis.scenery+VisualAnalysis.celebrations+VisualAnalysis.activities+VisualAnalysis.routine).isSubset(of:supported),"Scoring must use labels the installed image model supports")
        for count in [1,2,6,10,30,51,102,153] {
            let shots=MontageTimeline.make(videos:Array(repeating:false,count:count),seconds:60,pulse:0.5,phase:0.12)
            expect(shots.flatMap{$0.indices}==Array(0..<count),"Every selected image must appear exactly once")
            expect(shots.allSatisfy{$0.end>$0.start},"Every shot must have positive duration")
            for i in 1..<shots.count { expect(abs(shots[i].start-shots[i-1].end)<0.0001,"Timeline must be contiguous") }
            expect(shots.last!.end<=60,"Timeline must respect the selected length")
        }
        let montage=MontageTimeline.make(videos:Array(repeating:false,count:102),seconds:60)
        expect(montage.contains{$0.indices.count==4},"Dense recaps should include grids")
        expect(montage.filter{$0.end-$0.start<1}.count>40,"The montage should not be ten slow slides")
        let coast=try image("public/sample/coast.webp"), picnic=try image("public/sample/picnic.webp")
        let a=try VisualAnalysis.inspect(coast,check:{}),b=try VisualAnalysis.inspect(picnic,check:{})
        expect(a.0.eligible && a.0.facets.contains("Places & scenery"),"Real coastal photograph should qualify")
        expect(b.0.eligible && b.0.facets.contains(where:{$0.contains("People")}),"Real social picnic should qualify")
        var distance:Float=0;try a.1!.computeDistance(&distance,to:b.1!)
        expect(distance>VisualAnalysis.nearDuplicateDistance,"Different memories must not be treated as duplicates")
        let resizedContext=CGContext(data:nil,width:550,height:365,bitsPerComponent:8,bytesPerRow:2200,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        resizedContext.draw(coast,in:CGRect(x:0,y:0,width:550,height:365))
        let resized=try VisualAnalysis.inspect(resizedContext.makeImage()!,check:{})
        var duplicateDistance:Float=1;try a.1!.computeDistance(&duplicateDistance,to:resized.1!)
        FileHandle.standardError.write(Data("Feature distances: resized=\(duplicateDistance), different=\(distance)\n".utf8))
        expect(duplicateDistance<VisualAnalysis.nearDuplicateDistance,"A resized copy of the same photograph should be skipped")
        let ctx=CGContext(data:nil,width:900,height:1200,bitsPerComponent:8,bytesPerRow:3600,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        ctx.setFillColor(CGColor(gray:1,alpha:1));ctx.fill(CGRect(x:0,y:0,width:900,height:1200))
        let font=CTFontCreateWithName("Helvetica" as CFString,25,nil)
        for i in 0..<24 {
            let text=i==0 ? "BIOLOGY EXAM - NAME: __________" : "\(i). Explain the answer and show all of your work."
            let line=CTLineCreateWithAttributedString(NSAttributedString(string:text,attributes:[NSAttributedString.Key(kCTFontAttributeName as String):font]))
            ctx.textPosition=CGPoint(x:45,y:1140-i*43);CTLineDraw(line,ctx)
        }
        let document=try VisualAnalysis.inspect(ctx.makeImage()!,check:{})
        expect(!document.0.eligible,"The image model must reject a rendered test paper")
        print("Vision tests passed. Coast: \(Int(a.0.score)); picnic: \(Int(b.0.score)); document: \(document.0.reason); distinct-image distance: \(distance); montage: \(montage.count) shots / 102 images.")
    }
}
