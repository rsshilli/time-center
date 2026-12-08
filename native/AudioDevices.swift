// Lists the Mac's microphones and speakers, and switches the Mac's sound output, for Time Center's Settings.
//
//   audio-devices list                 prints one JSON line:
//     {"inputs":[{"uid":…,"name":…,"isDefault":true}], "outputs":[…]}
//   audio-devices set-output <uid>     makes that speaker the Mac's output (the same as the Sound menu)
//                                      and prints {"ok":true}
//
// A device's uid is CoreAudio's unique id; for a microphone it is also AVCaptureDevice.uniqueID, which is what
// the call recorder (MeetingRecorder.swift, --mic) and ScreenCaptureKit take. Errors print {"error":"…"}, exit 1.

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

/// The address of a property on the whole system or a device, in the main scope.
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

/// The system's current default device for input or output.
func defaultDevice(_ selector: AudioObjectPropertySelector) -> AudioDeviceID {
    var where_ = address(selector)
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

/// How many channels a device has on one side (input or output).
func channels(_ id: AudioDeviceID, _ scope: AudioObjectPropertyScope) -> Int {
    var where_ = address(kAudioDevicePropertyStreamConfiguration, scope)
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

/// The devices with channels on one side, the default marked.
func devices(_ scope: AudioObjectPropertyScope, defaultSelector: AudioObjectPropertySelector) -> [[String: Any]] {
    let current = defaultDevice(defaultSelector)
    return allDevices().compactMap { id in
        guard channels(id, scope) > 0, let uid = text(id, kAudioDevicePropertyDeviceUID),
              let name = text(id, kAudioObjectPropertyName) else {
            return nil
        }
        return ["uid": uid, "name": name, "isDefault": id == current]
    }
}

/// Makes the speaker with this uid the Mac's sound output.
func setOutput(_ uid: String) {
    guard let id = allDevices().first(where: { text($0, kAudioDevicePropertyDeviceUID) == uid && channels($0, kAudioObjectPropertyScopeOutput) > 0 }) else {
        fail("That speaker isn't connected any more.")
    }
    var where_ = address(kAudioHardwarePropertyDefaultOutputDevice)
    var value = id
    let status = AudioObjectSetPropertyData(AudioObjectID(kAudioObjectSystemObject), &where_, 0, nil, UInt32(MemoryLayout<AudioDeviceID>.size), &value)
    guard status == noErr else {
        fail("macOS didn't switch the speaker (error \(status)).")
    }
    say(["ok": true])
}

let args = CommandLine.arguments
if args.count >= 2 && args[1] == "list" {
    say([
        "inputs": devices(kAudioObjectPropertyScopeInput, defaultSelector: kAudioHardwarePropertyDefaultInputDevice),
        "outputs": devices(kAudioObjectPropertyScopeOutput, defaultSelector: kAudioHardwarePropertyDefaultOutputDevice),
    ])
} else if args.count >= 3 && args[1] == "set-output" {
    setOutput(args[2])
} else {
    fail("usage: audio-devices list | audio-devices set-output <uid>")
}
