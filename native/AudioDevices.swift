// Tells Time Center's Settings which microphone the Mac uses by default: the one Mac Dictation (the mic button)
// and the call recorder listen on. It is changed in the Mac's Sound settings, not here.
//
//   audio-devices list    prints one JSON line: {"inputs":[{"uid":…,"name":…,"isDefault":true}, …]}
//
// Errors print {"error":"…"} and exit 1.

import CoreAudio
import Foundation

/// Prints a JSON object on one line.
func say(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj), let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

/// Reports a problem and exits.
func fail(_ message: String) -> Never {
    say(["error": message])
    exit(1)
}

/// The address of a property on the whole system or a device, in the main element.
func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

/// Every audio device CoreAudio knows.
func allDevices() -> [AudioDeviceID] {
    var where_ = address(kAudioHardwarePropertyDevices)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &where_, 0, nil, &size) == noErr else {
        return []
    }
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &where_, 0, nil, &size, &ids) == noErr else {
        return []
    }
    return ids
}

/// The system's current default microphone.
func defaultInput() -> AudioDeviceID {
    var where_ = address(kAudioHardwarePropertyDefaultInputDevice)
    var id = AudioDeviceID(0)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &where_, 0, nil, &size, &id)
    return id
}

/// A device's string property (its name or unique id).
func text(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String? {
    var where_ = address(selector)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(id, &where_, 0, nil, &size, &value) == noErr, let value else {
        return nil
    }
    return value.takeRetainedValue() as String
}

/// How many input channels a device has (0 for a speaker).
func inputChannels(_ id: AudioDeviceID) -> Int {
    var where_ = address(kAudioDevicePropertyStreamConfiguration, kAudioObjectPropertyScopeInput)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &where_, 0, nil, &size) == noErr, size > 0 else {
        return 0
    }
    let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { raw.deallocate() }
    guard AudioObjectGetPropertyData(id, &where_, 0, nil, &size, raw) == noErr else {
        return 0
    }
    let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
    return list.reduce(0) { $0 + Int($1.mNumberChannels) }
}

/// The microphones, with the Mac's default marked.
func microphones() -> [[String: Any]] {
    let current = defaultInput()
    return allDevices().compactMap { id in
        guard inputChannels(id) > 0, let uid = text(id, kAudioDevicePropertyDeviceUID),
              let name = text(id, kAudioObjectPropertyName) else {
            return nil
        }
        return ["uid": uid, "name": name, "isDefault": id == current]
    }
}

let args = CommandLine.arguments
if args.count >= 2 && args[1] == "list" {
    say(["inputs": microphones()])
} else {
    fail("usage: audio-devices list")
}
