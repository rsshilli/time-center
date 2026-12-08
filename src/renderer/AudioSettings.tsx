import { useEffect, useRef, useState } from "react";
import type { AudioDevices } from "../shared/audio";
import { readableError } from "./CalendarSettings";
import { meterLevel, openMicrophone } from "./microphone";

/** How often the level meter redraws, in milliseconds. */
const METER_MS = 80;

/**
 * Settings → Audio: which microphone dictation and call recording use (with a live level meter, so you can see it
 * hears you), and which speaker the Mac plays through.
 */
export function AudioSettings() {
  const [devices, setDevices] = useState<AudioDevices | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Bumped by every read and change, so a slow, older reply can't replace a newer list.
  const request = useRef(0);

  /** Reads the devices again: on opening, when one is plugged in or out, and after a change. */
  const refresh = async () => {
    const mine = ++request.current;
    try {
      const list = await window.timeCenter.getAudioDevices();
      if (mine === request.current) {
        setDevices(list);
      }
    } catch (error) {
      setMessage(readableError(error));
    }
  };

  useEffect(() => {
    void refresh();
    /** Re-reads the list when a device is plugged in or out. */
    const onChange = () => void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", onChange);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", onChange);
  }, []);

  /**
   * Runs a change and shows the new list, or why it failed.
   * @param change The call to make.
   * @param done What to say when it worked.
   */
  const apply = async (change: () => Promise<AudioDevices>, done: string) => {
    setBusy(true);
    const mine = ++request.current;
    try {
      const list = await change();
      if (mine === request.current) {
        setDevices(list);
      }
      setMessage(done);
    } catch (error) {
      setMessage(readableError(error));
    } finally {
      setBusy(false);
    }
  };

  const macMic = devices?.inputs.find((input) => input.isDefault);
  const picked = devices?.microphone ?? null;
  const pickedConnected = picked === null || devices?.inputs.some((input) => input.uid === picked.uid) === true;
  const inUse = picked && pickedConnected ? picked.name : (macMic?.name ?? "the Mac's default");
  const speaker = devices?.outputs.find((output) => output.isDefault);

  return (
    <section className="audio-settings">
      <h1>Audio</h1>
      <p className="lead">
        The microphone the mic button and call recording listen to, and the speaker your Mac plays through.
      </p>
      <div className="settings">
        <label>
          Microphone
          <select
            value={picked && pickedConnected ? picked.uid : ""}
            disabled={!devices || busy}
            onChange={(event) =>
              void apply(() => window.timeCenter.setMicrophone(event.target.value), event.target.value ? "Microphone saved." : "Using the Mac's default microphone.")
            }
          >
            <option value="">Mac's default{macMic ? ` (${macMic.name})` : ""}</option>
            {devices?.inputs.map((input) => (
              <option key={input.uid} value={input.uid}>
                {input.name}
              </option>
            ))}
          </select>
        </label>
        <p className="hint audio-in-use">
          In use: <strong>{inUse}</strong>
          {!pickedConnected && picked && <span className="error"> ({picked.name} isn't connected, so the Mac's default is used)</span>}
        </p>
        <MicLevel key={inUse} />
        <label>
          Speaker
          <select
            value={speaker?.uid ?? ""}
            disabled={!devices || busy || devices.outputs.length === 0}
            onChange={(event) => void apply(() => window.timeCenter.setSpeaker(event.target.value), "Speaker switched.")}
          >
            {devices?.outputs.map((output) => (
              <option key={output.uid} value={output.uid}>
                {output.name}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          This switches your Mac's sound output for every app, like the Sound menu does. Calls are recorded whichever speaker you use.
        </p>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => void playTestTone()}>
            Play a test sound
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => void refresh()}>
            Refresh the list
          </button>
        </div>
      </div>
      {message && <p className="message">{message}</p>}
    </section>
  );
}

/**
 * A button that opens the microphone dictation would use and shows how loud it hears you, until pressed again.
 * Remounted (and so closed) whenever the microphone in use changes.
 */
function MicLevel() {
  const [level, setLevel] = useState<number | null>(null);
  const [label, setLabel] = useState("");
  const [missed, setMissed] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = useRef<{ stream: MediaStream; context: AudioContext; timer: ReturnType<typeof setInterval> } | null>(null);
  // Bumped by every close, so a microphone that finishes opening after Stop or a remount is let go at once.
  const generation = useRef(0);

  /** Lets go of the microphone, and of one still opening. */
  const close = () => {
    generation.current += 1;
    if (open.current) {
      clearInterval(open.current.timer);
      open.current.stream.getTracks().forEach((track) => track.stop());
      void open.current.context.close();
      open.current = null;
    }
    setLevel(null);
    setOpening(false);
  };

  useEffect(() => close, []);

  /** Opens the microphone and starts measuring it. */
  const start = async () => {
    const mine = generation.current;
    setError(null);
    setOpening(true);
    try {
      const mic = await openMicrophone();
      if (mine !== generation.current) {
        mic.stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      context.createMediaStreamSource(mic.stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        setLevel(meterLevel(samples));
      }, METER_MS);
      open.current = { stream: mic.stream, context, timer };
      setLabel(mic.label);
      setMissed(mic.missed);
      setLevel(0);
    } catch (caught) {
      if (mine === generation.current) {
        setError(`Couldn't open the microphone: ${readableError(caught)}. Check Microphone in the Permissions tab.`);
      }
    } finally {
      if (mine === generation.current) {
        setOpening(false);
      }
    }
  };

  return (
    <div className="mic-level">
      <button
        type="button"
        className="secondary"
        disabled={opening}
        onClick={() => (level === null ? void start() : close())}
      >
        {opening ? "Opening the microphone…" : level === null ? "Test the microphone" : "Stop the test"}
      </button>
      {level !== null && (
        <>
          <div className="mic-meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
            <i style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
          <p className="hint">Talk: the bar should move. Hearing from {label || "the microphone"}.</p>
          {missed && <p className="error">Couldn't open {missed}, so this is the Mac's default microphone.</p>}
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Plays a short, soft two-note chime through the Mac's current speaker. */
async function playTestTone(): Promise<void> {
  const context = new AudioContext();
  const gain = context.createGain();
  gain.connect(context.destination);
  const start = context.currentTime;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.2, start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
  for (const [frequency, at] of [
    [660, 0],
    [880, 0.15],
  ]) {
    const tone = context.createOscillator();
    tone.frequency.value = frequency;
    tone.connect(gain);
    tone.start(start + at);
    tone.stop(start + 0.6);
  }
  setTimeout(() => void context.close(), 800);
}
