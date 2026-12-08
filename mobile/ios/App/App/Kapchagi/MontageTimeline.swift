import Foundation

struct MontageShot {
    let indices: [Int]
    var start: Double
    var end: Double
}
enum MontageTransitionKind: String, CaseIterable {
    case cut, whip, zoom, split, gridIn, gridOut
}
struct MontageTransition {
    let kind: MontageTransitionKind
    let duration: Double
    let direction: Double
    static let cut = MontageTransition(kind: .cut, duration: 0, direction: 1)
}
enum MontageTimeline {
    /// Motion finishes on the existing music-aligned boundary. Short shots keep
    /// readable hold time; a transition never extends the requested video length.
    static func transitions(for shots: [MontageShot]) -> [MontageTransition] {
        guard shots.count > 1 else { return [] }
        return (0..<shots.count-1).map { index in
            let from = shots[index], to = shots[index+1]
            let kind: MontageTransitionKind
            if from.indices.count == 4 { kind = .gridOut }
            else if to.indices.count == 4 { kind = .gridIn }
            else if index == 0 || index == shots.count-2 { kind = .zoom }
            else {
                switch index % 12 {
                case 3, 10: kind = .whip
                case 5: kind = .split
                case 8: kind = .zoom
                default: kind = .cut
                }
            }
            guard kind != .cut else { return .cut }
            let target = (kind == .gridIn || kind == .gridOut) ? 0.40 : (kind == .split ? 0.36 : 0.30)
            let span = min(target, (from.end-from.start)*0.42, (to.end-to.start)*0.42)
            guard span >= 0.14 else { return .cut }
            return MontageTransition(kind: kind, duration: span, direction: (index/3)%2 == 0 ? 1 : -1)
        }
    }
    /// Reference-inspired pacing: an opening hold, short runs, occasional grids, a final hold.
    /// Every selected item appears exactly once. Short libraries do not get padded with repeats.
    static func make(videos: [Bool], seconds: Double, pulse: Double = 0, phase: Double = 0, labels: [String] = []) -> [MontageShot] {
        guard !videos.isEmpty else { return [] }
        let count = videos.count
        let duration = min(seconds, max(3, Double(count) * 2))
        if count == 1 { return [MontageShot(indices: [0], start: 0, end: min(5, duration))] }
        var groups: [[Int]] = []; var cursor = 0
        while cursor < count {
            if count >= 28 && cursor % 16 == 6 && cursor + 4 < count - 1 && !videos[cursor..<cursor+4].contains(true) && (labels.count != count || Set(labels[cursor..<cursor+4]).count == 1) {
                groups.append(Array(cursor..<cursor+4)); cursor += 4
            } else { groups.append([cursor]); cursor += 1 }
        }
        let intro = min(4, max(1.2, duration * 0.08))
        let outro = min(2, max(0.8, duration * 0.04))
        let rhythm = [0.6, 0.6, 0.85, 0.5, 0.65, 1.1, 0.55, 0.7]
        let middle = groups.indices.dropFirst().dropLast()
        let weights = middle.map { index in groups[index].count > 1 ? 1.2 : (videos[groups[index][0]] ? 1.25 : rhythm[index % rhythm.count]) }
        let available = max(0.2, duration - intro - outro)
        let weightTotal = max(0.1, weights.reduce(0, +))
        var result: [MontageShot] = []; var ideal = 0.0; var start = 0.0
        for i in groups.indices {
            let span = i == 0 ? intro : (i == groups.count - 1 ? outro : available * weights[i-1] / weightTotal)
            ideal += span
            // Manual picks may exceed the automatic pacing budget. Preserve every
            // pick without creating negative durations in a short recap.
            let minimum = min(0.22,duration/Double(groups.count)*0.5)
            let grid = pulse > 0 ? pulse / 2 : 0
            let snapped = grid > 0 ? ((ideal-phase)/grid).rounded()*grid+phase : ideal
            let end = i == groups.count - 1 ? duration : min(duration - Double(groups.count-i-1)*minimum, max(start+minimum, snapped))
            result.append(MontageShot(indices: groups[i], start: start, end: end)); start = end
        }
        return result
    }
}
