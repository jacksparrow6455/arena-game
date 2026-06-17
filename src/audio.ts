// All sound is synthesized live with the Web Audio API — no dependencies, no
// asset files. Each effect is a short oscillator note with an exponential
// volume decay (the classic "blip"). Browsers block audio until the user
// interacts, so initAudio() must be called from a real input event first.

let actx: AudioContext | null = null;

export function initAudio(): void {
  if (!actx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    actx = new Ctor();
  }
  if (actx.state === "suspended") void actx.resume();
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0): void {
  if (!actx) return;
  const t = actx.currentTime + delay;
  const osc = actx.createOscillator();
  const gain = actx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur); // smooth fade-out
  osc.connect(gain).connect(actx.destination);
  osc.start(t);
  osc.stop(t + dur);
}

export const sfx = {
  hit: () => tone(200 + Math.random() * 40, 0.05, "square", 0.03),
  pickup: () => tone(880, 0.06, "triangle", 0.04),
  levelUp: () => {
    tone(523, 0.1, "triangle", 0.07, 0);
    tone(659, 0.1, "triangle", 0.07, 0.08);
    tone(784, 0.16, "triangle", 0.07, 0.16);
  },
  hurt: () => tone(110, 0.18, "sawtooth", 0.1),
  bossDie: () => {
    tone(90, 0.4, "sawtooth", 0.16);
    tone(60, 0.5, "square", 0.1, 0.05);
  },
  gameOver: () => {
    tone(440, 0.2, "triangle", 0.09, 0);
    tone(330, 0.2, "triangle", 0.09, 0.2);
    tone(220, 0.45, "triangle", 0.09, 0.4);
  },
};
