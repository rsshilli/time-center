// Time Center's call recorder. Started by the app when a call begins, stopped (stdin closed) when it ends.
//
// One ScreenCaptureKit stream carries both sides of the call: `.audio` is everything this Mac plays (the
// other people, "them"), `.microphone` is you ("me"). Each side is resampled to 16 kHz mono and
//   - written whole to `<out-dir>/<side>.m4a`, the recording kept for 30 days, and
//   - cut into WAV chunks at a pause under `<out-dir>/chunks/`, for whisper to transcribe as the call goes.
// Beside each microphone chunk goes `<chunk>.wav.ref`: what this Mac played over the same stretch, starting
// REF_LEAD_SEC earlier, so Time Center can take the other people's voices (heard through the speakers) out of it.
// Chunks with no speech in them are dropped here: whisper invents "Thank you." out of silence.
// Adapted from QbDCode's common/qbdcode-shell/chat/listen-capture.swift, which records this way on this Mac.
//
// Usage: meeting-recorder <out-dir>
// stdout, one JSON object per line:
//   {"ready":true,"mic":true|false}                       recording (mic false: macOS refused the microphone)
//   {"wav":"<path>","src":"me"|"them","t0":<epoch ms>}    a chunk to transcribe
//   {"error":"<plain words>"}                             fatal; exits non-zero
// Stops when stdin closes (Time Center quit, crashed or the call ended), finishing both files first.

import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit

let RATE = 16000.0
/// Shortest chunk worth cutting at a pause.
let MIN_SEC = 4.0
/// Cut here even mid-sentence, or the transcript lags too far behind the talk.
let MAX_SEC = 18.0
/// This much quiet ends a chunk.
let PAUSE_SEC = 0.5
/// RMS of a 30 ms frame below this counts as quiet.
let QUIET = Float(0.006)
/// A chunk with less speech than this is dropped.
let MIN_SPEECH_SEC = 0.6
/// How much earlier than its microphone chunk a reference starts, so a late echo can be lined up (echoGate.ts).
let REF_LEAD_SEC = 0.5
/// How much of what this Mac played is kept for references: more than the longest chunk plus the lead.
let HISTORY_SEC = 40.0

/// Lines are printed from the capture queue and the main thread; the lock keeps them whole.
let sayLock = NSLock()

/// Prints one JSON line for Time Center.
func say(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj), let text = String(data: data, encoding: .utf8) else {
        return
    }
    sayLock.lock()
    defer { sayLock.unlock() }
    // The throwing write: once Time Center has quit nobody reads stdout, and the old write() raises on a
    // closed pipe, which would kill the recorder before it finishes its .m4a files.
    try? FileHandle.standardOutput.write(contentsOf: (text + "\n").data(using: .utf8)!)
}

/// Reports a fatal problem and exits.
func fail(_ message: String) -> Never {
    say(["error": message])
    exit(2)
}

/// One side of the call: its resampler, its whole-call file, and the samples waiting to become a chunk.
final class Side {
    let src: String
    let chunkDir: URL
    let fileURL: URL
    var file: AVAudioFile?
    /// The other people's side, whose recent sound is saved beside each of this side's chunks (set on "me" only).
    var reference: Side?
    /// Whether this side keeps its recent sound for the other side's references (set on "them" only).
    var keepsHistory = false
    /// The last HISTORY_SEC of this side's sound, and when its last sample arrived (epoch ms).
    var history: [Float] = []
    var historyEnd: Double = 0
    /// When this side's first sound was heard (epoch ms), to line the two sides up when they're mixed.
    var firstAt: Double?
    var converter: AVAudioConverter?
    var inFormat: AVAudioFormat?
    var samples: [Float] = []
    var t0: Double = 0
    var seq = 0
    let out = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: RATE, channels: 1, interleaved: false)!

    /// - Parameters:
    ///   - src: "me" or "them".
    ///   - dir: The recording's folder.
    init(_ src: String, _ dir: URL) {
        self.src = src
        chunkDir = dir.appendingPathComponent("chunks", isDirectory: true)
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: RATE,
            AVNumberOfChannelsKey: 1,
            AVEncoderBitRateKey: 32000,
        ]
        fileURL = dir.appendingPathComponent("\(src).m4a")
        file = try? AVAudioFile(forWriting: fileURL, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        if file == nil {
            say(["warning": "Could not create \(src).m4a; the transcript still works."])
        }
    }

    /// Takes one buffer from the stream: converts it, writes it to the file, and cuts a chunk at a pause.
    func add(_ sampleBuffer: CMSampleBuffer) {
        guard let pcm = Side.pcm(sampleBuffer) else {
            return
        }
        if inFormat == nil || !(inFormat!.isEqual(pcm.format)) {
            inFormat = pcm.format
            converter = AVAudioConverter(from: pcm.format, to: out)
        }
        guard let converter else {
            return
        }
        let capacity = AVAudioFrameCount(Double(pcm.frameLength) * RATE / pcm.format.sampleRate) + 64
        guard let converted = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: capacity) else {
            return
        }
        var given = false
        var error: NSError?
        converter.convert(to: converted, error: &error) { _, status in
            if given {
                status.pointee = .noDataNow
                return nil
            }
            given = true
            status.pointee = .haveData
            return pcm
        }
        if error != nil || converted.frameLength == 0 {
            return
        }
        if firstAt == nil {
            firstAt = Date().timeIntervalSince1970 * 1000 - Double(converted.frameLength) / RATE * 1000
        }
        try? file?.write(from: converted)
        let fresh = UnsafeBufferPointer(start: converted.floatChannelData![0], count: Int(converted.frameLength))
        if keepsHistory {
            let now = Date().timeIntervalSince1970 * 1000
            let freshMs = Double(fresh.count) / RATE * 1000
            // A gap in the stream (nothing sent while nothing played) is filled with silence, so every sample
            // keeps its real time and the references line up with the microphone.
            let gapMs = historyEnd > 0 ? now - freshMs - historyEnd : 0
            if gapMs > 100 {
                history.append(contentsOf: [Float](repeating: 0, count: min(Int(gapMs / 1000 * RATE), Int(HISTORY_SEC * RATE))))
            }
            history.append(contentsOf: fresh)
            historyEnd = now
            let keep = Int(HISTORY_SEC * RATE)
            if history.count > keep + Int(RATE) * 5 {
                history.removeFirst(history.count - keep)
            }
        }
        if samples.isEmpty {
            t0 = Date().timeIntervalSince1970 * 1000 - Double(converted.frameLength) / RATE * 1000
        }
        samples.append(contentsOf: fresh)
        let seconds = Double(samples.count) / RATE
        if seconds >= MAX_SEC || (seconds >= MIN_SEC && quietTail()) {
            flush()
        }
    }

    /// Root-mean-square loudness of samples[from..<to].
    func rms(_ from: Int, _ to: Int) -> Float {
        if to <= from {
            return 0
        }
        var sum: Float = 0
        for index in from..<to {
            sum += samples[index] * samples[index]
        }
        return (sum / Float(to - from)).squareRoot()
    }

    /// Whether the last PAUSE_SEC was quiet, i.e. a good place to cut.
    func quietTail() -> Bool {
        let tail = Int(PAUSE_SEC * RATE)
        if samples.count < tail {
            return false
        }
        let frame = Int(0.03 * RATE)
        var index = samples.count - tail
        while index + frame <= samples.count {
            if rms(index, index + frame) >= QUIET {
                return false
            }
            index += frame
        }
        return true
    }

    /// Writes the waiting samples as a chunk, unless there's too little speech in them to be worth it.
    func flush() {
        defer { samples.removeAll(keepingCapacity: true) }
        let frame = Int(0.03 * RATE)
        var speech = 0
        var index = 0
        while index + frame <= samples.count {
            if rms(index, index + frame) >= QUIET * 2 {
                speech += 1
            }
            index += frame
        }
        if Double(speech) * 0.03 < MIN_SPEECH_SEC {
            return
        }
        seq += 1
        let url = chunkDir.appendingPathComponent("\(src)-\(Int(t0))-\(seq).wav")
        // The reference goes first, so it's there whenever Time Center sees the chunk.
        if let reference {
            _ = writeWav(url.appendingPathExtension("ref"), reference.recent(from: t0 - REF_LEAD_SEC * 1000, count: samples.count + Int(REF_LEAD_SEC * RATE)))
        }
        if writeWav(url, samples) {
            say(["wav": url.path, "src": src, "t0": Int(t0)])
        }
    }

    /// This side's sound from a moment on, from the kept history; silence where it reaches outside it.
    /// - Parameters:
    ///   - from: The moment (epoch ms).
    ///   - count: How many samples.
    func recent(from: Double, count: Int) -> [Float] {
        var out = [Float](repeating: 0, count: count)
        let first = history.count - Int(((historyEnd - from) / 1000 * RATE).rounded())
        for index in 0..<count {
            let at = first + index
            if at >= 0 && at < history.count {
                out[index] = history[at]
            }
        }
        return out
    }

    /// Writes samples as 16-bit PCM WAV, via a temporary name so a reader never sees half a file.
    func writeWav(_ url: URL, _ samples: [Float]) -> Bool {
        var data = Data()
        func u32(_ value: UInt32) {
            var little = value.littleEndian
            data.append(Data(bytes: &little, count: 4))
        }
        func u16(_ value: UInt16) {
            var little = value.littleEndian
            data.append(Data(bytes: &little, count: 2))
        }
        let bytes = UInt32(samples.count * 2)
        data.append("RIFF".data(using: .ascii)!)
        u32(36 + bytes)
        data.append("WAVE".data(using: .ascii)!)
        data.append("fmt ".data(using: .ascii)!)
        u32(16)
        u16(1)
        u16(1)
        u32(UInt32(RATE))
        u32(UInt32(RATE) * 2)
        u16(2)
        u16(16)
        data.append("data".data(using: .ascii)!)
        u32(bytes)
        var pcm = [Int16](repeating: 0, count: samples.count)
        for (index, value) in samples.enumerated() {
            pcm[index] = Int16(max(-1, min(1, value)) * 32767)
        }
        pcm.withUnsafeBufferPointer {
            data.append(UnsafeBufferPointer(
                start: UnsafeRawPointer($0.baseAddress!).assumingMemoryBound(to: UInt8.self), count: $0.count * 2))
        }
        let partial = url.appendingPathExtension("part")
        do {
            try data.write(to: partial)
            try FileManager.default.moveItem(at: partial, to: url)
            return true
        } catch {
            return false
        }
    }

    /// Finishes the whole-call file so it plays, then writes the last chunk. The file goes first: it is the
    /// part that can't be recovered later, while a chunk left on disk is picked up on the next start.
    func finish() {
        file?.close()
        file = nil
        flush()
    }

    /// Copies a stream buffer into an AVAudioPCMBuffer in its own format.
    static func pcm(_ sampleBuffer: CMSampleBuffer) -> AVAudioPCMBuffer? {
        guard let description = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbdPointer = CMAudioFormatDescriptionGetStreamBasicDescription(description)
        else {
            return nil
        }
        var asbd = asbdPointer.pointee
        guard let format = AVAudioFormat(streamDescription: &asbd) else {
            return nil
        }
        let count = AVAudioFrameCount(CMSampleBufferGetNumSamples(sampleBuffer))
        guard count > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: count) else {
            return nil
        }
        buffer.frameLength = count
        let status = CMSampleBufferCopyPCMDataIntoAudioBufferList(
            sampleBuffer, at: 0, frameCount: Int32(count), into: buffer.mutableAudioBufferList)
        return status == noErr ? buffer : nil
    }
}

/// The stream and both sides.
final class Capture: NSObject, SCStreamOutput, SCStreamDelegate {
    let them: Side
    let me: Side
    let queue = DispatchQueue(label: "recorder.audio")
    var stream: SCStream?

    /// - Parameter dir: The recording's folder.
    init(_ dir: URL) {
        them = Side("them", dir)
        me = Side("me", dir)
        them.keepsHistory = true
        me.reference = them
    }

    /// Starts the stream. Screen Recording covers the system audio; the microphone needs its own permission.
    func start() async {
        if !CGPreflightScreenCaptureAccess() {
            fail("macOS hasn't allowed Time Center to record the screen and system audio (Privacy & Security → Screen & System Audio Recording).")
        }
        let micAllowed = await AVCaptureDevice.requestAccess(for: .audio)
        let content: SCShareableContent
        do {
            content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        } catch {
            fail("Couldn't start capturing system audio: \(error.localizedDescription)")
        }
        guard let display = content.displays.first else {
            fail("No display found to capture audio from.")
        }
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = Int(RATE)
        config.channelCount = 1
        config.captureMicrophone = micAllowed
        // The microphone picked in Time Center's Settings; one that isn't connected leaves the Mac's default.
        if let micUID, AVCaptureDevice(uniqueID: micUID) != nil {
            config.microphoneCaptureDeviceID = micUID
        }
        // Audio only; the API needs a video side, so it is made as small and slow as it allows.
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 10, timescale: 1)
        config.queueDepth = 3
        let newStream = SCStream(filter: SCContentFilter(display: display, excludingWindows: []), configuration: config, delegate: self)
        do {
            try newStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            try newStream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
            if micAllowed {
                try newStream.addStreamOutput(self, type: .microphone, sampleHandlerQueue: queue)
            }
            try await newStream.startCapture()
        } catch {
            fail("Couldn't start recording: \(error.localizedDescription)")
        }
        stream = newStream
        say(["ready": true, "mic": micAllowed])
    }

    /// Hands each audio buffer to its side; the tiny video frames are ignored.
    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        if type == .audio {
            them.add(sampleBuffer)
        } else if type == .microphone {
            me.add(sampleBuffer)
        }
    }

    /// The stream died (e.g. permission withdrawn): finish the files, then report it.
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        queue.sync {
            them.finish()
            me.finish()
        }
        mixSides()
        fail("Recording stopped: \(error.localizedDescription)")
    }

    /// Stops the stream, finishes both sides, mixes them into one file and exits.
    func stop() {
        let done = DispatchSemaphore(value: 0)
        if let stream {
            stream.stopCapture { _ in done.signal() }
            _ = done.wait(timeout: .now() + 2)
        }
        queue.sync {
            them.finish()
            me.finish()
        }
        mixSides()
        exit(0)
    }

    /// Mixes the two sides into `call.m4a`, each placed at the moment its first sound arrived, then deletes
    /// them. Time Center names that file after the meeting. If mixing fails, the two side files are kept.
    func mixSides() {
        let present = [them, me].filter { $0.firstAt != nil && FileManager.default.fileExists(atPath: $0.fileURL.path) }
        guard let base = present.compactMap({ $0.firstAt }).min(), let dir = present.first?.fileURL.deletingLastPathComponent() else {
            return
        }
        mixFiles(present.map { (url: $0.fileURL, offset: ($0.firstAt! - base) / 1000) }, into: dir.appendingPathComponent("call.m4a"))
    }
}

/// Mixes audio files into one m4a, each starting `offset` seconds in, and deletes them once it's written.
/// - Returns: Whether the mixed file was written.
@discardableResult
func mixFiles(_ placed: [(url: URL, offset: Double)], into output: URL) -> Bool {
    let result = MixResult()
    let done = DispatchSemaphore(value: 0)
    // Detached: the calling thread waits on the semaphore below, so the work must not need it.
    Task.detached {
        defer { done.signal() }
        do {
            let composition = AVMutableComposition()
            for side in placed {
                let asset = AVURLAsset(url: side.url)
                guard let source = try await asset.loadTracks(withMediaType: .audio).first,
                      let track = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
                else {
                    continue
                }
                let duration = try await asset.load(.duration)
                let at = CMTime(seconds: side.offset, preferredTimescale: Int32(RATE))
                try track.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: source, at: at)
            }
            guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetAppleM4A) else {
                return
            }
            try? FileManager.default.removeItem(at: output)
            try await export.export(to: output, as: .m4a)
            result.ok = true
        } catch {
            say(["warning": "Couldn't mix the two sides into one file: \(error.localizedDescription)"])
        }
    }
    _ = done.wait(timeout: .now() + 300)
    if result.ok {
        for side in placed {
            try? FileManager.default.removeItem(at: side.url)
        }
    }
    return result.ok
}

/// Whether the mix finished, set from the mixing task and read after it.
final class MixResult: @unchecked Sendable {
    var ok = false
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    fail("usage: meeting-recorder <out-dir> [--mic <uid>] | meeting-recorder --mix <dir>")
}
// Mix-only: a folder left with me.m4a / them.m4a (recorded before calls were mixed, or a mix that failed).
// When each side's first sound came isn't known any more, so both start at 0, which can be up to a second off.
if args[1] == "--mix" {
    guard args.count >= 3 else {
        fail("usage: meeting-recorder --mix <dir>")
    }
    let dir = URL(fileURLWithPath: args[2], isDirectory: true)
    let sides = ["them", "me"].map { dir.appendingPathComponent("\($0).m4a") }
        .filter { FileManager.default.fileExists(atPath: $0.path) }
        .map { (url: $0, offset: 0.0) }
    exit(!sides.isEmpty && mixFiles(sides, into: dir.appendingPathComponent("call.m4a")) ? 0 : 1)
}
let outDir = URL(fileURLWithPath: args[1], isDirectory: true)
// `<out-dir> --mic <uid>`: record that microphone (AVCaptureDevice.uniqueID) instead of the Mac's default.
let micUID: String? = args.count >= 4 && args[2] == "--mic" ? args[3] : nil
do {
    try FileManager.default.createDirectory(
        at: outDir.appendingPathComponent("chunks", isDirectory: true), withIntermediateDirectories: true)
} catch {
    fail("Couldn't create \(outDir.path): \(error.localizedDescription)")
}
let capture = Capture(outDir)
// Printing after Time Center has gone must fail quietly, not end the process mid-finish.
signal(SIGPIPE, SIG_IGN)
signal(SIGTERM, SIG_IGN)
let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
term.setEventHandler { capture.stop() }
term.resume()
// stdin closing means Time Center is gone or the call ended; never keep recording with nobody reading.
DispatchQueue.global().async {
    while readLine() != nil {}
    DispatchQueue.main.async { capture.stop() }
}
Task { await capture.start() }
dispatchMain()
