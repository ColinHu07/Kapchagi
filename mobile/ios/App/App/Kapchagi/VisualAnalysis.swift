import Foundation
import Vision
import CoreImage
import CoreGraphics
import CoreML

/// Scores content, never identities or personal characteristics. Images stay on device.
struct VisualAssessment: Codable {
    static let version = 2
    let version: Int
    let score: Double
    let eligible: Bool
    let reason: String
    let labels: [String]
    let facets: [String]
    let people: Int
    let smiles: Int
    let aesthetic: Double
    let utility: Bool
    let textCoverage: Double
}

struct VisualSignals {
    var classifications: [String: Double]
    var faces: Int
    var humans: Int
    var smiles: Int
    var aesthetic: Double
    var utility: Bool
    var textCoverage: Double
    var textRegions: Int
    var color: Double
}

enum VisualAnalysis {
    // Conservative content-similarity threshold for Vision's normalized feature prints.
    static let nearDuplicateDistance: Float = 0.65
    private static func configure(_ request: VNRequest) throws {
        #if targetEnvironment(simulator)
        if #available(iOS 17.0, *) {
            let devices = try request.supportedComputeStageDevices
            if let cpu = devices[.main]?.first(where: { if case .cpu = $0 { return true }; return false }) {
                request.setComputeDevice(cpu, for: .main)
            }
        } else { request.usesCPUOnly = true }
        #endif
    }
    // Identifiers are from VNClassifyImageRequest.supportedIdentifiers(), not guessed captions.
    static let scenery = ["beach", "ocean", "shore", "cliff", "mountain", "waterfall", "forest", "lake", "river", "sunset_sunrise", "cityscape", "skyscraper", "bridge", "park", "amusement_park", "snow", "flower"]
    static let celebrations = ["celebration", "wedding", "graduation", "concert", "fireworks", "carnival", "wedding_cake", "birthday_cake"]
    static let activities = ["sport", "ballgames", "football", "soccer", "basketball", "tennis", "watersport", "winter_sport", "skydiving", "snowboarding", "skateboarding", "ballet_dancer", "bellydance", "dancing", "camping"]
    static let documents = ["document", "printed_page", "receipt", "checkbook", "newspaper", "chart", "diagram", "screenshot", "passport", "credit_card", "gift_card"]
    static let ordinary = ["bottle", "cup", "mug", "computer_keyboard", "computer_mouse", "computer_monitor", "computer_tower", "desk", "bookshelf", "pen", "cardboard_box"]
    static let routine = ["classroom", "chalkboard", "whiteboard", "desk", "office_supplies"]

    static func assessment(_ s: VisualSignals) -> VisualAssessment {
        func confidence(_ names: [String]) -> Double { names.map { s.classifications[$0] ?? 0 }.max() ?? 0 }
        let people = max(s.faces, s.humans)
        let peopleConfidence = max(confidence(["people", "crowd"]), people > 0 ? 0.85 : 0)
        let social = people >= 2 || confidence(["crowd"]) >= 0.55
        let scene = confidence(scenery)
        let event = confidence(celebrations)
        // Sports labels can also describe a ball/equipment sitting on a desk.
        // Require participants; a scenic campsite can qualify without people.
        let action = peopleConfidence >= 0.35 ? confidence(activities) : min(confidence(["camping"]), confidence(["outdoor"]))
        // A guitar on a desk is not a performance; a stadium alone is not a game.
        let performance = peopleConfidence >= 0.5 ? min(confidence(["performance", "music"]), confidence(["musical_instrument", "singer", "dancing"])) : 0
        let game = peopleConfidence >= 0.5 ? confidence(["stadium"]) : 0
        let play = peopleConfidence >= 0.5 ? confidence(["costume", "board_game"]) : 0
        let activity = max(action, performance, game, play)
        let animal = confidence(["animal", "dog", "cat"])
        let doc = confidence(documents)
        let object = confidence(ordinary)
        let classroom = confidence(["classroom"])
        let board = confidence(["chalkboard", "whiteboard"])
        let workspace = confidence(["desk", "computer_monitor", "office_supplies"])
        let textHeavy = s.textCoverage >= 0.06 && s.textRegions >= 5
        let teaching = classroom >= 0.28 || (peopleConfidence >= 0.35 && (board >= 0.3 || (doc >= 0.35 && textHeavy)))
        let routineSetting = teaching || workspace >= 0.5
        let smiles = min(s.smiles, max(s.faces, people))
        // Detect visible expressions, not a person's emotional state or identity.
        let sharedSmiles = social && smiles >= 2
        let groupSmile = s.faces >= 2 && smiles >= 1 && !textHeavy && board < 0.3
        let strongEvent = event >= 0.45 || action >= 0.55 || game >= 0.55 || performance >= 0.5 || play >= 0.55
        let joyfulClassroom = sharedSmiles || groupSmile
        let expressedMoment = smiles > 0 && (!routineSetting || joyfulClassroom)
        let socialMoment = social && s.aesthetic >= 0.18 && !routineSetting && !s.utility
        let scenicMoment = scene >= 0.4 && s.aesthetic >= 0.1 && !routineSetting
        let eventMoment = event >= 0.35
        let activeMoment = activity >= 0.4
        let petMoment = animal >= 0.55 && s.aesthetic >= 0.25 && !routineSetting
        let foodOuting = confidence(["food"]) >= 0.5 && confidence(["restaurant"]) >= 0.35 && s.aesthetic >= 0.3 && !routineSetting
        // Neither a face, image beauty nor bright colors can qualify a photo alone.
        let hasMoment = expressedMoment || socialMoment || scenicMoment || eventMoment || activeMoment || petMoment || foodOuting
        var reason = "moment"
        if teaching && !strongEvent && !joyfulClassroom {
            reason = "classroom-routine"
        } else if workspace >= 0.5 && !strongEvent && !sharedSmiles {
            reason = "everyday-routine"
        } else if (doc > 0.4 || (s.textCoverage > 0.18 && s.textRegions >= 8)) && !strongEvent && !sharedSmiles {
            reason = "document"
        } else if s.utility && !strongEvent && !sharedSmiles {
            reason = "utility"
        } else if object > 0.42 && !hasMoment {
            reason = "ordinary-object"
        } else if s.aesthetic < -0.4 && !strongEvent && !expressedMoment {
            reason = "low-quality"
        } else if !hasMoment {
            reason = peopleConfidence >= 0.35 ? "no-moment-cue" : "low-interest"
        }
        var facets: [String] = []
        if expressedMoment { facets.append("Smiling faces") }
        if eventMoment { facets.append("Celebrations") }
        if activeMoment { facets.append(performance >= 0.4 ? "Performances" : "Activities") }
        if socialMoment || joyfulClassroom { facets.append("People together") }
        if scenicMoment { facets.append("Places & scenery") }
        if petMoment { facets.append("Animals") }
        if foodOuting { facets.append("Food & outings") }
        if s.color > 0.38 && hasMoment && reason == "moment" { facets.append("Colorful scenes") }
        let score = min(100, max(0, 28 + s.aesthetic * 20
            + (socialMoment || joyfulClassroom ? 12.0 : 0.0)
            + (expressedMoment ? 12 + min(10, Double(smiles)*3) : 0)
            + (scenicMoment ? scene*22 : 0) + event*28 + activity*22
            + (petMoment ? animal*15 : 0) + (foodOuting ? 10.0 : 0.0)
            + s.color*3))
        if reason == "moment" && score < 45 { reason = "weak-moment" }
        let contentLabels = Set(scenery + celebrations + activities + documents + ordinary + routine + ["people", "crowd", "animal", "dog", "cat", "food", "stadium", "performance", "musical_instrument", "restaurant", "costume", "board_game"])
        let labels = s.classifications.filter { $0.value >= 0.2 && contentLabels.contains($0.key) }.sorted { $0.value > $1.value }.prefix(8).map { $0.key }
        return VisualAssessment(version: VisualAssessment.version, score: score, eligible: reason == "moment", reason: reason, labels: labels, facets: facets, people: people, smiles: smiles, aesthetic: s.aesthetic, utility: s.utility, textCoverage: s.textCoverage)
    }

    static func inspect(_ image: CGImage, check: () throws -> Void) throws -> (VisualAssessment, VNFeaturePrintObservation?) {
        try check()
        let classifier = VNClassifyImageRequest()
        let faces = VNDetectFaceRectanglesRequest()
        let humans = VNDetectHumanRectanglesRequest()
        let text = VNDetectTextRectanglesRequest()
        let fingerprint = VNGenerateImageFeaturePrintRequest()
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        for request in [classifier, faces, humans, text, fingerprint] as [VNRequest] { try configure(request) }
        try handler.perform([classifier, faces, humans, text, fingerprint])
        try check()
        var aesthetic = 0.0
        var utility = false
        if #available(iOS 18.0, macOS 15.0, *) {
            let aesthetics = VNCalculateImageAestheticsScoresRequest()
            try configure(aesthetics)
            try handler.perform([aesthetics])
            guard let result = aesthetics.results?.first else { throw NSError(domain: "KapchagiVision", code: 1, userInfo: [NSLocalizedDescriptionKey: "Visual analysis did not return a result."]) }
            aesthetic = Double(result.overallScore); utility = result.isUtility
        }
        try check()
        var smiles = 0
        if !(faces.results ?? []).isEmpty, let detector = CIDetector(ofType: CIDetectorTypeFace, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]) {
            smiles = detector.features(in: CIImage(cgImage: image), options: [CIDetectorSmile: true]).compactMap { $0 as? CIFaceFeature }.filter { $0.hasSmile }.count
        }
        let rectangles = text.results ?? []
        let signals = VisualSignals(classifications: Dictionary((classifier.results ?? []).map { ($0.identifier, Double($0.confidence)) }, uniquingKeysWith: max), faces: faces.results?.filter { $0.confidence > 0.4 }.count ?? 0, humans: humans.results?.filter { $0.confidence > 0.5 }.count ?? 0, smiles: smiles, aesthetic: aesthetic, utility: utility, textCoverage: min(1, rectangles.reduce(0) { $0 + Double($1.boundingBox.width * $1.boundingBox.height) }), textRegions: rectangles.count, color: colorfulness(image))
        return (assessment(signals), fingerprint.results?.first)
    }

    private static func colorfulness(_ image: CGImage) -> Double {
        var pixels = [UInt8](repeating: 0, count: 32 * 32 * 4)
        return pixels.withUnsafeMutableBytes { bytes in
            guard let ctx = CGContext(data: bytes.baseAddress, width: 32, height: 32, bitsPerComponent: 8, bytesPerRow: 128, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return 0 }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: 32, height: 32))
            let data = bytes.bindMemory(to: UInt8.self)
            var sum = 0.0
            for i in stride(from: 0, to: data.count, by: 4) {
                let r = Double(data[i]), g = Double(data[i + 1]), b = Double(data[i + 2])
                let top = max(r, max(g, b)), bottom = min(r, min(g, b))
                if top > 35 { sum += (top - bottom) / top }
            }
            return sum / 1024
        }
    }
}
