let context: AudioContext | null = null;

/** A short local confirmation tone. No network, no audio asset, no sound without a save gesture. */
export function playSavedSound(enabled: boolean): void {
  if (!enabled) return;
  try {
    const AudioClass =
      window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioClass) return;
    context ??= new AudioClass();
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(660, now);
    oscillator.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.15);
    void context.resume();
  } catch {
    // Audio can be unavailable in restricted browser sessions; it is never part of saving.
  }
}
