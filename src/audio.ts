import type { Word } from './types';

let clip: HTMLAudioElement | undefined;
let generation = 0;
let timer: number | undefined;
export function stopAudio() {
  generation++;
  clearTimeout(timer);
  clip?.pause();
  clip = undefined;
  window.speechSynthesis?.cancel();
}

export function pronounce(word: Word, onFailure: () => void) {
  stopAudio();
  const current = generation;
  function fail() {
    if (current === generation) onFailure();
  }
  function speech() {
    if (current !== generation) return;
    clearTimeout(timer);
    clip?.pause();
    if (!window.speechSynthesis) return fail();
    try {
      const utterance = new SpeechSynthesisUtterance(word.headword);
      utterance.lang = 'en-GB';
      utterance.voice = speechSynthesis.getVoices().find((v) => v.lang === 'en-GB') ?? null;
      utterance.onerror = fail;
      utterance.onstart = () => {
        if (current === generation) clearTimeout(timer);
      };
      timer = window.setTimeout(fail, 5000);
      speechSynthesis.cancel();
      speechSynthesis.speak(utterance);
    } catch {
      fail();
    }
  }
  if (!word.audioUrl) return speech();
  const audio = new Audio(word.audioUrl);
  clip = audio;
  let fallbackStarted = false;
  function fallback() {
    if (fallbackStarted || current !== generation) return;
    fallbackStarted = true;
    audio.removeAttribute('src');
    speech();
  }
  audio.onerror = fallback;
  audio.onplaying = () => {
    if (!fallbackStarted && current === generation) clearTimeout(timer);
  };
  timer = window.setTimeout(fallback, 4000);
  audio.play().catch(fallback);
}

let context: AudioContext | undefined;
// Unlock within the submit gesture, before IndexedDB resolves.
export function unlockSound() {
  try {
    context ??= new AudioContext();
    if (context.state !== 'running') void context.resume().catch(() => {});
  } catch {
    /* Sound is optional. */
  }
}
export function reward(chain: number, instant: boolean) {
  const ctx = context;
  if (!ctx || ctx.state !== 'running') return;
  const base = 440 * 2 ** (Math.min(8, chain - 1) / 12);
  const notes = chain > 1 && !instant ? [1, 1.5] : [1];
  notes.forEach((factor, i) => {
    const at = ctx.currentTime + i * 0.075;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.frequency.value = base * factor;
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(0.08, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.13);
  });
}
