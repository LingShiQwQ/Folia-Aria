/// Now Playing extrapolates elapsed time while its playback rate is nonzero.
struct FoliaNowPlayingProgress {
    struct Update {
        let elapsed: Double
        let rate: Double
        let seekChanged: Bool
    }

    private var lastSequence = -1
    private var generation = -1
    private var state = ""
    private var seekSerial: Int?
    private var seekPhase: String?
    private var lastPublishedAt = -Double.infinity

    mutating func update(_ snapshot: [String: Any], at now: Double, metadataChanged: Bool) -> Update? {
        guard let sequence = snapshot["sequence"] as? Int, sequence > lastSequence,
              let item = snapshot["generation"] as? Int, item >= generation else { return nil }
        let nextState = snapshot["state"] as? String ?? ""
        let seek = snapshot["seek"] as? [String: Any]
        let serial = seek?["serial"] as? Int
        let phase = seek?["phase"] as? String
        let seekChanged = serial != seekSerial || phase != seekPhase
        let shouldPublish = seekChanged || metadataChanged || item != generation || nextState != state || now - lastPublishedAt >= 1
        lastSequence = sequence
        generation = item
        state = nextState
        seekSerial = serial
        seekPhase = phase
        guard shouldPublish else { return nil }
        lastPublishedAt = now
        let target = phase == "pending" ? seek?["target"] as? Double : nil
        return Update(
            elapsed: target ?? (snapshot["position"] as? Double ?? 0),
            rate: target == nil ? (snapshot["rate"] as? Double ?? 0) : 0,
            seekChanged: seekChanged
        )
    }
}
