import { displayLabel } from "../shared/audio";

/** A level this loud fills the Settings meter; speech close to a mic peaks around here. */
const FULL_SCALE_RMS = 0.25;

/**
 * Opens the Mac's default microphone, the one Mac Dictation and the call recorder hear, for the Settings level meter.
 * @returns The open stream, and the microphone's name as the Mac shows it.
 */
export async function openMicrophone(): Promise<{ stream: MediaStream; label: string }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  return { stream, label: displayLabel(stream.getAudioTracks()[0]?.label ?? "") };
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
