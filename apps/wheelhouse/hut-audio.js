/* A single mono noise buffer feeds the room and short paper/chalk sounds.
   Only the bell control calls enable. Returning from the background needs another tap. */
export function createAudio() {
  let ctx, master, buffer, rain, creakTimer, suspendTimer;
  let enabled = false,
    weather = 'green',
    boats = 0;

  function gain(level) {
    const node = ctx.createGain();
    node.gain.value = level;
    return node;
  }
  function ramp(param, value, seconds) {
    const now = ctx.currentTime;
    const current = param.value;
    param.cancelScheduledValues(now);
    param.setValueAtTime(current, now);
    param.linearRampToValueAtTime(value, now + seconds);
  }
  function filter(type, hz, q = 0.7) {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = hz;
    node.Q.value = q;
    return node;
  }
  function tone(hz, type = 'sine') {
    const source = ctx.createOscillator();
    source.type = type;
    source.frequency.value = hz;
    return source;
  }
  function noise() {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    return source;
  }
  function bed(type, hz, level) {
    const source = noise(),
      volume = gain(level);
    source.connect(filter(type, hz)).connect(volume).connect(master);
    source.start(0, Math.random() * buffer.duration);
    return volume.gain;
  }
  function build() {
    ctx = new AudioContext();
    master = gain(0);
    master.connect(ctx.destination);
    buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const lap = bed('bandpass', 460, 0.087);
    const swell = tone(0.091);
    swell.connect(gain(0.06)).connect(lap);
    swell.start();
    bed('lowpass', 185, 0.11);
    rain = bed('highpass', 2300, 0);
    const hum = tone(96);
    hum.connect(gain(0.005)).connect(master);
    hum.start();
    // Sparse impulses, softened through the metal lamp housing.
    // Safari permits only one non-null buffer assignment per source.
    const fire = ctx.createBufferSource();
    fire.loop = true;
    fire.buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    const sparks = fire.buffer.getChannelData(0);
    for (let i = 0; i < sparks.length; i++) if (Math.random() < 0.00045) sparks[i] = samples[i];
    fire.connect(filter('lowpass', 1450)).connect(gain(0.065)).connect(master);
    fire.start();
  }
  function burst(source, peak, attack, duration, pass) {
    const now = ctx.currentTime;
    const volume = gain(0);
    const level = volume.gain;
    level.setValueAtTime(0, now);
    level.linearRampToValueAtTime(peak, now + attack);
    level.exponentialRampToValueAtTime(0.00001, now + duration);
    level.linearRampToValueAtTime(0, now + duration + 0.01);
    (pass ? source.connect(pass) : source).connect(volume).connect(master);
    source.start(now);
    source.stop(now + duration + 0.02);
  }
  function scheduleCreak() {
    creakTimer = setTimeout(
      () => {
        if (!enabled) return;
        const wood = tone(162 + Math.random() * 29, 'sawtooth');
        wood.frequency.exponentialRampToValueAtTime(110, ctx.currentTime + 0.38);
        burst(wood, 0.053, 0.095, 0.78, filter('bandpass', 530, 4));
        scheduleCreak();
      },
      9000 + Math.random() * 11000,
    );
  }
  function setWeather(ci) {
    weather = ci;
    if (rain) ramp(rain, ci === 'red' ? 0.034 : ci === 'amber' ? 0.011 : 0, 1.4);
  }
  function bell() {
    if (!enabled) return;
    burst(tone(588), 0.095, 0.013, 2.6);
    burst(tone(1189), 0.032, 0.008, 1.45);
  }
  function disable() {
    enabled = false;
    clearTimeout(creakTimer);
    clearTimeout(suspendTimer);
    if (!ctx) return;
    const fade = document.hidden ? 0.035 : 0.6;
    ramp(master.gain, 0, fade);
    suspendTimer = setTimeout(() => ctx.suspend().catch(() => {}), fade * 1000 + 30);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ctx) disable();
  });
  async function enable(on) {
    if (!on || document.hidden) {
      disable();
      return;
    }
    if (enabled) return;
    clearTimeout(suspendTimer);
    try {
      if (!ctx) build();
      enabled = true;
      const ready = ctx.resume();
      ramp(master.gain, 0.25, 0.6);
      setWeather(weather);
      scheduleCreak();
      await ready;
    } catch {
      disable();
    }
  }
  return {
    enable,
    isOn: () => enabled,
    bell,
    setWeather,
    setBoats(n) {
      if (n > boats) bell();
      boats = n;
    },
    tap() {
      if (enabled) burst(noise(), 0.36, 0.003, 0.09, filter('bandpass', 2370, 2.1));
    },
    paper() {
      if (!enabled) return;
      const pass = filter('highpass', 670);
      pass.frequency.exponentialRampToValueAtTime(5100, ctx.currentTime + 0.16);
      burst(noise(), 0.105, 0.043, 0.37, pass);
    },
  };
}
