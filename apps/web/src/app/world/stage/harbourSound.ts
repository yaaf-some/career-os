import { CONTENT_TOWN, SETTINGS_TOWN } from './engine/sdf';
import { BELL_PERIOD, HAMMER_PERIOD } from './engine/voyageLife';

// Synthesised locally after an explicit tap. No samples or network requests.
export function harbourSound(context: AudioContext) {
  const mix = context.createGain();
  mix.gain.value = 0.4;
  mix.connect(context.destination);
  const noise = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
  const channel = noise.getChannelData(0);
  for (let i = 0; i < channel.length; i++) channel[i] = 2 * Math.random() - 1;
  function wash(frequency: number, q: number) {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(mix);
    source.start();
    return gain.gain;
  }
  const water = wash(520, 0.72),
    wind = wash(235, 3.4),
    rain = wash(3200, 0.6);
  function note(hz: number, end: number, volume: number, duration: number, attack = 0.008) {
    if (volume < 0.0005) return;
    const t = context.currentTime;
    const src = context.createOscillator(),
      gain = context.createGain();
    src.frequency.setValueAtTime(hz, t);
    src.frequency.exponentialRampToValueAtTime(end, t + duration);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(gain).connect(mix);
    src.start(t);
    src.stop(t + duration);
  }
  let last = -1;
  const visibility = () => {
    if (document.hidden) void context.suspend();
    else void context.resume().catch(() => {});
  };
  document.addEventListener('visibilitychange', visibility);
  return {
    close() {
      document.removeEventListener('visibilitychange', visibility);
      void context.close();
    },
    update(seconds: number, x: number, z: number, speed: number, shower: number) {
      if (document.hidden || context.state !== 'running') return;
      if (seconds >= last && seconds - last < 0.06) return;
      const near = (town: typeof SETTINGS_TOWN | typeof CONTENT_TOWN) =>
        Math.max(0, 1 - Math.hypot(x - town.dockX, z - town.dockZ) / 18);
      const west = near(SETTINGS_TOWN),
        east = near(CONTENT_TOWN);
      const t = context.currentTime;
      const lap = (1 + Math.sin(seconds * 2.7 + Math.sin(seconds * 1.27))) / 2;
      water.setTargetAtTime(0.078 + 0.16 * lap ** 3 + speed * 0.035, t, 0.11);
      wind.setTargetAtTime(
        (0.09 + 0.15 * west + 0.17 * shower) * (1 + Math.sin(seconds * 0.62) * 0.46),
        t,
        0.4,
      );
      rain.setTargetAtTime(shower * 0.23, t, 0.25);
      const crossed = (period: number, at: number) =>
        last >= 0 &&
        seconds > last &&
        seconds - last < 1 &&
        Math.floor((last - at) / period) < Math.floor((seconds - at) / period);
      if (crossed(BELL_PERIOD, 1)) {
        for (const [ratio, level, decay] of [
          [0.5, 0.09, 5],
          [1, 0.15, 4.2],
          [1.008, 0.066, 3.7],
          [1.19, 0.055, 2],
          [2.01, 0.042, 1.5],
          [2.72, 0.03, 0.7],
        ]) {
          note(315 * ratio, 315 * ratio, level * west, decay);
        }
      }
      if (crossed(HAMMER_PERIOD, 0.65) || crossed(HAMMER_PERIOD, 1.45)) {
        note(310, 130, 0.18 * east, 0.14);
        note(1200, 750, 0.064 * east, 0.085);
      }
      if (crossed(6.7, 2.35)) {
        const strain = (0.03 * Math.max(west, east)) / (speed + 1);
        note(165, 251, strain, 0.6, 0.19);
        note(334, 496, strain * 0.56, 0.46, 0.14);
      }
      if (crossed(2.43, 0.42)) note(108, 51, 0.056 * (west + east), 0.38, 0.04);
      last = seconds;
    },
  };
}
