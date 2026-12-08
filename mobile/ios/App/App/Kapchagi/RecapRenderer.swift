import Foundation
import AVFoundation
import Photos
import UIKit
import CoreVideo

final class RecapRenderer {
    let token: WorkToken
    let progress: (String,Int)->Void
    private let compositor = MontageCompositor()
    init(token:WorkToken,progress:@escaping(String,Int)->Void){self.token=token;self.progress=progress}
    struct Scene {
        let asset: PHAsset
        let caption: String
        let x: CGFloat
        let y: CGFloat
        let originalAudio: Bool
        let manual: Bool
        let stampTitle: String
        let stampDate: String
        let stampKey: String
        var start: Double
        var end: Double
        var mediaStart: Double
    }
    struct Media {
        let image: UIImage?
        let video: AVAsset?
        let generator: AVAssetImageGenerator?
    }
    func render(scenes input:[[String:Any]],seconds:Double,portrait:Bool,musicPath:String?) throws -> (URL,Double) {
        guard !input.isEmpty,input.count<=180 else{throw RecapError(message:"Add photos to your recap first.")}
        let music:URL
        if let musicPath {music=try PhotoLibrary.localFile(musicPath,inFolder:"music")}
        else {guard let bundled=Bundle.main.url(forResource:"piano",withExtension:"mp3",subdirectory:"public/audio")else{throw RecapError(message:"The included music is missing.")};music=bundled}
        let musicAsset=AVURLAsset(url:music)
        guard musicAsset.duration.seconds.isFinite,musicAsset.duration.seconds>0,!musicAsset.tracks(withMediaType:.audio).isEmpty else{throw RecapError(message:"This song cannot be opened. Choose an MP3, M4A or WAV file.")}
        let beat = beatGrid(music)
        var scenes: [Scene] = []
        for item in input {
            try token.check()
            guard let id = item["id"] as? String else { throw RecapError(message: "A photo is missing. Refresh your library.") }
            let asset = try PhotoLibrary.asset(id)
            guard PhotoLibrary.eligible(asset) else { throw RecapError(message: "A photo is no longer available. Refresh your library.") }
            func crop(_ key: String) -> CGFloat { let value = (item[key] as? NSNumber)?.doubleValue ?? 50; return CGFloat(value.isFinite ? min(100,max(0,value))/100 : 0.5) }
            scenes.append(Scene(asset: asset, caption: String((item["caption"] as? String ?? "").prefix(56)), x: crop("cropX"), y: crop("cropY"), originalAudio: item["originalAudio"] as? Bool ?? false, manual: item["manual"] as? Bool ?? false, stampTitle: String((item["stampTitle"] as? String ?? "").prefix(48)), stampDate: String((item["stampDate"] as? String ?? "").prefix(40)), stampKey: String((item["stampKey"] as? String ?? "").prefix(120)), start: 0, end: 0, mediaStart: 0))
        }
        let shots = MontageTimeline.make(videos: scenes.map { $0.asset.mediaType == .video }, seconds: seconds, pulse: beat.interval, phase: beat.phase, labels: scenes.map { $0.stampKey })
        let duration = shots.last!.end
        let transitions = MontageTimeline.transitions(for: shots)
        for (position, shot) in shots.enumerated() {
            let overlap = position > 0 ? transitions[position-1].duration : 0
            for index in shot.indices {
                scenes[index].start = shot.start; scenes[index].end = shot.end
                scenes[index].mediaStart = max(0, shot.start-overlap)
            }
        }
        let directory=try PhotoLibrary.folder("exports")
        let silent=directory.appendingPathComponent(UUID().uuidString+"-silent.mp4")
        let output=directory.appendingPathComponent("Kapchagi-2026-"+UUID().uuidString+".mp4")
        defer{try? FileManager.default.removeItem(at:silent)}
        let size=portrait ? CGSize(width:720,height:1280) : CGSize(width:1280,height:720)
        let writer=try AVAssetWriter(outputURL:silent,fileType:.mp4)
        let settings:[String:Any]=[AVVideoCodecKey:AVVideoCodecType.h264,AVVideoWidthKey:Int(size.width),AVVideoHeightKey:Int(size.height),AVVideoCompressionPropertiesKey:[AVVideoAverageBitRateKey:5_000_000,AVVideoProfileLevelKey:AVVideoProfileLevelH264HighAutoLevel]]
        let writerInput=AVAssetWriterInput(mediaType:.video,outputSettings:settings);writerInput.expectsMediaDataInRealTime=false
        let adaptor=AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:writerInput,sourcePixelBufferAttributes:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32ARGB,kCVPixelBufferWidthKey as String:Int(size.width),kCVPixelBufferHeightKey as String:Int(size.height),kCVPixelBufferCGImageCompatibilityKey as String:true,kCVPixelBufferCGBitmapContextCompatibilityKey as String:true])
        guard writer.canAdd(writerInput)else{throw RecapError(message:"Video export could not start.")};writer.add(writerInput)
        guard writer.startWriting()else{throw writer.error ?? RecapError(message:"Video export could not start.")};writer.startSession(atSourceTime:.zero)
        var cached:[Int:Media]=[:];var originalClips:[(AVAsset,Double,Double)]=[]
        func load(_ index:Int)throws->Media{
            if let media=cached[index]{return media}
            let scene=scenes[index]
            progress("Loading your highlights",Int(scene.start/duration*90))
            let media:Media
            if scene.asset.mediaType == .video {
                let video=try PhotoLibrary.video(scene.asset,token:token)
                let generator=AVAssetImageGenerator(asset:video);generator.appliesPreferredTrackTransform=true;generator.maximumSize=CGSize(width:1600,height:1600);generator.requestedTimeToleranceBefore=CMTime(value:1,timescale:30);generator.requestedTimeToleranceAfter=CMTime(value:1,timescale:30)
                media=Media(image:nil,video:video,generator:generator)
                if scene.originalAudio{originalClips.append((video,scene.mediaStart,scene.end-scene.mediaStart))}
            }else{
                guard let prepared=try PhotoLibrary.prepare(scene.asset,token:token,manual:scene.manual),let path=prepared["previewPath"] as? String,let url=URL(string:path),let image=UIImage(contentsOfFile:url.path)else{throw RecapError(message:"A photo could not be loaded. Refresh your library.")}
                media=Media(image:image,video:nil,generator:nil)
            }
            cached[index]=media;return media
        }
        var shotIndex=0;let frames=Int(ceil(duration*30));var lastPercent = -1
        do {
            for frame in 0..<frames {
                try token.check();let time=Double(frame)/30
                while shotIndex < shots.count-1 && time >= shots[shotIndex].end { shotIndex += 1 }
                let shot = shots[shotIndex]
                let remaining = shot.end-time
                let transition = shotIndex < transitions.count ? transitions[shotIndex] : .cut
                let transitioning = transition.duration > 0 && remaining <= transition.duration
                let nextShot = transitioning ? shots[shotIndex+1] : nil
                let needed = Set(shot.indices + (nextShot?.indices ?? []))
                cached = cached.filter { needed.contains($0.key) }
                let current = try shot.indices.map { try load($0) }
                let upcoming = try nextShot?.indices.map { try load($0) }
                let readyDeadline=Date().addingTimeInterval(30)
                while !writerInput.isReadyForMoreMediaData {
                    try token.check();guard writer.status == .writing,Date()<readyDeadline else{throw writer.error ?? RecapError(message:"The video encoder stopped. Try a shorter recap.")};Thread.sleep(forTimeInterval:0.005)
                }
                try autoreleasepool {
                    guard let pool=adaptor.pixelBufferPool else{throw RecapError(message:"Video memory could not be allocated.")}
                    var buffer:CVPixelBuffer?;guard CVPixelBufferPoolCreatePixelBuffer(nil,pool,&buffer)==kCVReturnSuccess,let buffer else{throw RecapError(message:"Video memory is full. Try a shorter recap.")}
                    let image = try frameImage(scenes: shot.indices.map { scenes[$0] }, media: current, next: upcoming, nextScenes: nextShot?.indices.map { scenes[$0] }, time: time, size: size, transition: transition, transitionProgress: transitioning ? 1-remaining/transition.duration : 0, duration: duration, intro: shotIndex == 0)
                    CVPixelBufferLockBaseAddress(buffer,[]);defer{CVPixelBufferUnlockBaseAddress(buffer,[])}
                    guard let context=CGContext(data:CVPixelBufferGetBaseAddress(buffer),width:Int(size.width),height:Int(size.height),bitsPerComponent:8,bytesPerRow:CVPixelBufferGetBytesPerRow(buffer),space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipFirst.rawValue),let cg=image.cgImage else{throw RecapError(message:"A video frame could not be created.")}
                    context.draw(cg,in:CGRect(origin:.zero,size:size))
                    guard adaptor.append(buffer,withPresentationTime:CMTime(value:Int64(frame),timescale:30))else{throw writer.error ?? RecapError(message:"A video frame could not be saved.")}
                }
                let percent=Int(Double(frame)/Double(frames)*90)
                if percent != lastPercent{progress("Creating your recap",percent);lastPercent=percent}
            }
            writerInput.markAsFinished();let done=DispatchSemaphore(value:0);writer.finishWriting{done.signal()};try PhotoLibrary.wait(done,token:token,timeout:90){writer.cancelWriting()}
            guard writer.status == .completed else{throw writer.error ?? RecapError(message:"The video could not be completed.")}
            try mix(silent:silent,music:musicAsset,clips:originalClips,output:output,duration:duration)
            progress("Creating your recap",100);return(output,duration)
        }catch{writer.cancelWriting();try? FileManager.default.removeItem(at:output);throw error}
    }
    private func still(_ media:Media,time:Double)throws->UIImage {
        if let image=media.image{return image}
        guard let generator=media.generator,let video=media.video else{throw RecapError(message:"The video clip could not be read.")}
        let length=video.duration.seconds
        let target=max(0,min(length-0.05,time.truncatingRemainder(dividingBy:max(0.1,length))))
        return UIImage(cgImage:try generator.copyCGImage(at:CMTime(seconds:target,preferredTimescale:600),actualTime:nil))
    }
    private func shotImage(scenes: [Scene], media: [Media], time: Double, size: CGSize) throws -> UIImage {
        let images = try media.enumerated().map { try still($0.element, time: max(0, time-scenes[$0.offset].mediaStart)) }
        let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true; format.preferredRange = .standard
        return UIGraphicsImageRenderer(size: size, format: format).image { output in
            let ctx = output.cgContext; let bounds = CGRect(origin: .zero, size: size)
            UIColor.black.setFill(); ctx.fill(bounds)
            for (i, image) in images.enumerated() {
                let scene = scenes[i]
                let grid = images.count == 4
                let area = grid ? CGRect(x: CGFloat(i%2)*size.width/2+2, y: CGFloat(i/2)*size.height/2+2, width: size.width/2-4, height: size.height/2-4) : bounds
                ctx.saveGState(); ctx.clip(to: area)
                let movement = CGFloat(max(0,min(1,(time-scene.mediaStart)/max(0.1,scene.end-scene.mediaStart)))) * (grid ? 0.015 : 0.035)
                let scale = max(area.width/image.size.width, area.height/image.size.height)*(1+movement)
                let rect = CGRect(x: area.minX-(image.size.width*scale-area.width)*scene.x, y: area.minY-(image.size.height*scale-area.height)*scene.y, width: image.size.width*scale, height: image.size.height*scale)
                image.draw(in: rect)
                if !scene.caption.isEmpty {
                    let paragraph = NSMutableParagraphStyle(); paragraph.alignment = .center
                    let shadow = NSShadow(); shadow.shadowColor = UIColor.black.withAlphaComponent(0.75); shadow.shadowBlurRadius = 5
                    let font = UIFont.systemFont(ofSize: grid ? 20 : 32, weight: .semibold)
                    let attrs: [NSAttributedString.Key: Any] = [.font:font, .foregroundColor:UIColor.white, .paragraphStyle:paragraph, .shadow:shadow]
                    (scene.caption as NSString).draw(in: CGRect(x:area.minX+24,y:area.maxY-100,width:area.width-48,height:76), withAttributes:attrs)
                }
                ctx.restoreGState()
            }
            if let scene = scenes.first, !scene.stampTitle.isEmpty || !scene.stampDate.isEmpty {
                let title: [NSAttributedString.Key:Any] = [.font:UIFont.systemFont(ofSize:30,weight:.semibold),.foregroundColor:UIColor.white]
                let date: [NSAttributedString.Key:Any] = [.font:UIFont.systemFont(ofSize:24,weight:.medium),.foregroundColor:UIColor.white]
                let text = NSMutableAttributedString(string:scene.stampTitle,attributes:title)
                if !scene.stampDate.isEmpty { text.append(NSAttributedString(string:(scene.stampTitle.isEmpty ? "" : "\n")+scene.stampDate,attributes:date)) }
                let measured = text.boundingRect(with:CGSize(width:size.width-104,height:150),options:[.usesLineFragmentOrigin,.usesFontLeading],context:nil)
                let label = CGRect(x:32,y:32,width:ceil(measured.width)+32,height:ceil(measured.height)+24)
                UIColor.black.withAlphaComponent(0.78).setFill(); UIBezierPath(roundedRect:label,cornerRadius:8).fill()
                text.draw(with:label.insetBy(dx:16,dy:12),options:[.usesLineFragmentOrigin,.usesFontLeading],context:nil)
            }
        }
    }
    private func frameImage(scenes: [Scene], media: [Media], next: [Media]?, nextScenes: [Scene]?, time: Double, size: CGSize, transition: MontageTransition, transitionProgress: Double, duration: Double, intro: Bool) throws -> UIImage {
        var frame = try shotImage(scenes: scenes, media: media, time: time, size: size)
        if let next, let nextScenes {
            let upcoming = try shotImage(scenes: nextScenes, media: next, time: time, size: size)
            guard let from = frame.cgImage, let to = upcoming.cgImage else { throw RecapError(message: "A transition image could not be loaded.") }
            frame = UIImage(cgImage: try compositor.compose(from: from, to: to, kind: transition.kind, progress: transitionProgress, direction: transition.direction))
        }
        let fade = min(1, min(time/0.25, (duration-time)/0.5))
        if !intro && fade >= 1 { return frame }
        let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true; format.preferredRange = .standard
        return UIGraphicsImageRenderer(size: size, format: format).image { output in
            let ctx = output.cgContext; let bounds = CGRect(origin: .zero, size: size)
            frame.draw(in: bounds)
            if intro {
                let appear = min(1,max(0,(time-0.25)/0.45))
                let disappear = min(1,max(0,(scenes[0].end-time)/0.5))
                let alpha = CGFloat(appear * disappear)
                ctx.saveGState(); ctx.setAlpha(alpha)
                UIColor.black.withAlphaComponent(0.20).setFill(); ctx.fill(bounds)
                let paragraph = NSMutableParagraphStyle(); paragraph.alignment = .center
                let attrs: [NSAttributedString.Key:Any] = [.font:UIFont.systemFont(ofSize:72,weight:.bold),.foregroundColor:UIColor.white,.kern:8,.paragraphStyle:paragraph]
                ("2026" as NSString).draw(in:CGRect(x:30,y:size.height/2-45+12*(1-alpha),width:size.width-60,height:100),withAttributes:attrs)
                ctx.restoreGState()
            }
            if fade < 1 { UIColor.black.withAlphaComponent(1-max(0,fade)).setFill();ctx.fill(bounds) }
        }
    }
    private func mix(silent:URL,music:AVAsset,clips:[(AVAsset,Double,Double)],output:URL,duration:Double)throws {
        try token.check();progress("Adding your music",92)
        let composition=AVMutableComposition();let video=AVURLAsset(url:silent)
        guard let sourceVideo=video.tracks(withMediaType:.video).first,let videoTrack=composition.addMutableTrack(withMediaType:.video,preferredTrackID:kCMPersistentTrackID_Invalid),let sourceMusic=music.tracks(withMediaType:.audio).first,let musicTrack=composition.addMutableTrack(withMediaType:.audio,preferredTrackID:kCMPersistentTrackID_Invalid)else{throw RecapError(message:"The soundtrack could not be added.")}
        let total=CMTime(seconds:duration,preferredTimescale:600)
        try videoTrack.insertTimeRange(CMTimeRange(start:.zero,duration:total),of:sourceVideo,at:.zero)
        var cursor=0.0
        while cursor<duration {try token.check();let length=min(music.duration.seconds,duration-cursor);try musicTrack.insertTimeRange(CMTimeRange(start:.zero,duration:CMTime(seconds:length,preferredTimescale:600)),of:sourceMusic,at:CMTime(seconds:cursor,preferredTimescale:600));cursor+=length}
        let parameters=AVMutableAudioMixInputParameters(track:musicTrack);parameters.setVolume(0.85,at:.zero);parameters.setVolumeRamp(fromStartVolume:0,toEndVolume:0.85,timeRange:CMTimeRange(start:.zero,duration:CMTime(seconds:0.5,preferredTimescale:600)));parameters.setVolumeRamp(fromStartVolume:0.85,toEndVolume:0,timeRange:CMTimeRange(start:CMTime(seconds:max(0,duration-1.5),preferredTimescale:600),duration:CMTime(seconds:min(1.5,duration),preferredTimescale:600)))
        var mixParameters:[AVAudioMixInputParameters]=[parameters]
        for (asset,start,length) in clips {
            guard let source=asset.tracks(withMediaType:.audio).first,let target=composition.addMutableTrack(withMediaType:.audio,preferredTrackID:kCMPersistentTrackID_Invalid)else{continue}
            let span=min(length,asset.duration.seconds)
            try target.insertTimeRange(CMTimeRange(start:.zero,duration:CMTime(seconds:span,preferredTimescale:600)),of:source,at:CMTime(seconds:start,preferredTimescale:600))
            let clipParameters=AVMutableAudioMixInputParameters(track:target);clipParameters.setVolume(0.65,at:CMTime(seconds:start,preferredTimescale:600));mixParameters.append(clipParameters)
        }
        let audioMix=AVMutableAudioMix();audioMix.inputParameters=mixParameters
        guard let exporter=AVAssetExportSession(asset:composition,presetName:AVAssetExportPresetHighestQuality)else{throw RecapError(message:"Video export could not finish.")}
        exporter.outputURL=output;exporter.outputFileType = .mp4;exporter.shouldOptimizeForNetworkUse=true;exporter.audioMix=audioMix
        let finished=DispatchSemaphore(value:0);exporter.exportAsynchronously{finished.signal()}
        try PhotoLibrary.wait(finished,token:token,timeout:180){exporter.cancelExport()}
        guard exporter.status == .completed else{throw exporter.error ?? RecapError(message:"Video export could not finish.")}
    }
    private func beatGrid(_ url:URL)->(interval: Double, phase: Double) {
        // Estimate pulse and phase from onset energy. The timeline varies shot
        // lengths and aligns nearby cuts, rather than cutting on every beat.
        guard let file=try? AVAudioFile(forReading:url),let buffer=AVAudioPCMBuffer(pcmFormat:file.processingFormat,frameCapacity:2048)else{return (0,0)}
        var energy:[Double]=[];var frames:Int64=0;let maxFrames=Int64(file.processingFormat.sampleRate*90)
        while frames<maxFrames && !token.cancelled {
            do{try file.read(into:buffer)}catch{break}
            guard buffer.frameLength>0,let samples=buffer.floatChannelData?[0]else{break}
            var sum=0.0;for index in 0..<Int(buffer.frameLength){let value=Double(samples[index]);sum+=value*value}
            energy.append(sqrt(sum/Double(buffer.frameLength)));frames+=Int64(buffer.frameLength)
        }
        guard energy.count>40 else{return (0,0)}
        let onset=energy.indices.map{index in index>0 ? max(0,energy[index]-energy[index-1]):0}
        let rate=file.processingFormat.sampleRate/2048
        var best=0.0;var chosen=0.0
        for bpm in 75...160 {
            let lag=max(1,Int((60/Double(bpm)*rate).rounded()));guard onset.count>lag else{continue}
            var score=0.0;for index in lag..<onset.count{score+=onset[index]*onset[index-lag]}
            score/=Double(onset.count-lag)
            if score>best{best=score;chosen=60/Double(bpm)}
        }
        guard best > 0.000001, chosen > 0 else { return (0,0) }
        let lag = max(1,Int((chosen*rate).rounded()))
        var phase = 0; var phaseScore = 0.0
        for offset in 0..<lag {
            var score = 0.0
            for i in stride(from: offset, to: onset.count, by: lag) { score += onset[i] }
            if score > phaseScore { phaseScore = score; phase = offset }
        }
        return (chosen, Double(phase)/rate)
    }
}
