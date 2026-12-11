interface ChimePlayback {
  context: AudioContext;
  lastNote?: OscillatorNode;
  timeout?: number;
}
let active: ChimePlayback | undefined;

function release(playback: ChimePlayback): void {
  if (playback !== active) return;
  active = undefined;
  window.clearTimeout(playback.timeout);
  void playback.context.close().catch(() => {});
}

export function playHideoutChime(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    // Avoid queuing more notes while a browser waits for its first user gesture.
    if (active?.context.state === 'suspended') return;
    const playback = active ??= { context: new AudioCtx() };
    const ctx = playback.context;
    window.clearTimeout(playback.timeout);
    // A blocked or interrupted device can leave scheduled oscillators without an ended event.
    playback.timeout = window.setTimeout(() => release(playback), 2000);
    if (ctx.state === 'suspended') void ctx.resume().catch(() => release(playback));

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.28);

      osc.connect(gain);
      gain.connect(ctx.destination);
      if (idx === notes.length - 1) playback.lastNote = osc;
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
        if (osc === playback.lastNote) release(playback);
      };
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });
  } catch {
    if (active) release(active);
  }
}
