import { browserMicrophoneId, displayLabel } from "../shared/audio";

/** A level this loud fills the Settings meter; speech close to a mic peaks around here. */
const FULL_SCALE_RMS = 0.25;

/** Echo cancelling and noise suppression suit speech; one channel is all whisper wants. */
const SPEECH: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true };

/**
 * Opens the microphone picked in Settings, or the Mac's default when none was picked or it isn't connected.
 * Dictation and the Settings level meter both use this, so the meter shows what dictation will hear.
 * @returns The open stream, the name of the microphone it came from as the Mac shows it, and the picked microphone's
 *   name when it couldn't be opened and the default was used instead (else null).
 */
export async function openMicrophone(): Promise<{ stream: MediaStream; label: string; missed: string | null }> {
  const choice = await window.timeCenter.getMicrophone();
  const deviceId = choice ? browserMicrophoneId(await navigator.mediaDevices.enumerateDevices(), choice.name) : null;
  let stream: MediaStream | null = null;
  if (deviceId) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...SPEECH, deviceId: { exact: deviceId } } });
    } catch {
      // Unplugged between listing and opening; the default below says why if it fails too.
      stream = null;
    }
  }
  const missed = choice && !stream ? choice.name : null;
  stream ??= await navigator.mediaDevices.getUserMedia({ audio: SPEECH });
  return { stream, label: displayLabel(stream.getAudioTracks()[0]?.label ?? ""), missed };
}

/**
 * How full the Settings level meter is for a block of samples.
 * @param samples One block, -1 to 1.
 * @returns 0 (silence) to 1 (loud speech or more).
 */
export function meterLevel(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const sample of samples) {
    sum += sample * sample;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) / FULL_SCALE_RMS);
}
