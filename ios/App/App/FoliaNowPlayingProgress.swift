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
    private var lastElapsed = 0.0
    private var lastRate = 0.0
    private var lastDuration = 0.0

    mutating func update(_ snapshot: [String: Any], at now: Double, metadataChanged: Bool) -> Update? {
        guard let sequence = snapshot["sequence"] as? Int, sequence > lastSequence,
              let item = snapshot["generation"] as? Int, item >= generation else { return nil }
        let nextState = snapshot["state"] as? String ?? ""
        let seek = snapshot["seek"] as? [String: Any]
        let serial = seek?["serial"] as? Int
        let phase = seek?["phase"] as? String
        let seekChanged = serial != seekSerial || phase != seekPhase
        let target = phase == "pending" ? seek?["target"] as? Double : nil
        let elapsed = target ?? (snapshot["position"] as? Double ?? 0)
        let rate = target == nil ? (snapshot["rate"] as? Double ?? 0) : 0
        let duration = snapshot["duration"] as? Double ?? 0
        // The system advances the lock-screen clock between transport events.
        let drifted = lastPublishedAt.isFinite && abs(elapsed - (lastElapsed + (now - lastPublishedAt) * lastRate)) > 0.5
        let shouldPublish = seekChanged || metadataChanged || item != generation || nextState != state
            || rate != lastRate || duration != lastDuration || drifted
        lastSequence = sequence
        generation = item
        state = nextState
        seekSerial = serial
        seekPhase = phase
        guard shouldPublish else { return nil }
        lastPublishedAt = now
        lastElapsed = elapsed
        lastRate = rate
        lastDuration = duration
        return Update(elapsed: elapsed, rate: rate, seekChanged: seekChanged)
    }
}
