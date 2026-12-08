import { useEffect, useRef, useState } from "react";
import type { AudioDevices } from "../shared/audio";
import { readableError } from "./CalendarSettings";
import { meterLevel, openMicrophone } from "./microphone";

/** How often the level meter redraws, in milliseconds. */
const METER_MS = 80;

/**
 * Settings → Audio: shows which microphone the Mac uses by default, which is the one the mic button (Mac
 * Dictation) and call recording hear, with a level meter to check it hears you. It is changed in the Mac's Sound
 * settings, which a button opens.
 */
export function AudioSettings() {
  const [devices, setDevices] = useState<AudioDevices | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Bumped by every read, so a slow, older reply can't replace a newer one.
  const request = useRef(0);

  /** Reads the microphones again: on opening, and when one is plugged in or out or the default changes. */
  const refresh = async () => {
    const mine = ++request.current;
    try {
      const list = await window.timeCenter.getAudioDevices();
      if (mine === request.current) {
        setDevices(list);
        setMessage(null);
      }
    } catch (error) {
      setMessage(readableError(error));
    }
  };

  useEffect(() => {
    void refresh();
    /** Re-reads the list when a device is plugged in or out, or the Mac's default changes. */
    const onChange = () => void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", onChange);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", onChange);
  }, []);

  /**
   * Opens one of the Mac's settings panes, or says why it couldn't.
   * @param pane Which one.
   */
  const openPane = (pane: "sound" | "keyboard") => {
    window.timeCenter.openSystemSettings(pane).catch((error: unknown) => setMessage(readableError(error)));
  };

  const macMic = devices?.inputs.find((input) => input.isDefault);

  return (
    <section className="audio-settings">
      <h1>Audio</h1>
      <p className="lead">The mic button and call recording both listen on your Mac's default microphone.</p>
      <div className="settings">
        <p className="audio-in-use">
          Microphone: <strong>{devices ? (macMic?.name ?? "none found") : "…"}</strong>
        </p>
        <MicLevel key={macMic?.uid ?? ""} />
        <p className="hint">
          To use a different microphone, pick it under Input in the Mac's Sound settings. If the mic button does nothing,
          turn on Dictation in the Mac's Keyboard settings.
        </p>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => openPane("sound")}>
            Open Sound settings
          </button>
          <button type="button" className="secondary" onClick={() => openPane("keyboard")}>
            Open Keyboard settings
          </button>
        </div>
      </div>
      {message && <p className="message">{message}</p>}
    </section>
  );
}

/**
 * A button that opens the Mac's default microphone and shows how loud it hears you, until pressed again.
 * Remounted (and so closed) whenever the Mac's default microphone changes.
 */
function MicLevel() {
  const [level, setLevel] = useState<number | null>(null);
  const [label, setLabel] = useState("");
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
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
