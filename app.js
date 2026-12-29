"use strict";
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);
const state = {
  playing: false,
  manual: false,
  step: 0,
  bpm: 112,
  volumes: [0.75, 0.65, 0.55],
  muted: [false, false, false],
  energy: [0, 0, 0],
  events: [],
  elapsed: 0,
  density: 0.55,
  warmth: 0.45,
  scatter: 0.4,
  delay: 0.3,
  pointer: { x: 0.5, y: 0.5, active: false },
  hover: 0,
  seed: (Math.random() * 1e6) | 0,
};
let ctx,
  master,
  limiter,
  filter,
  delay,
  feedback,
  wet,
  noise,
  voiceBuses,
  voiceDucks,
  voiceAnalysers,
  voiceSpectra,
  analyser,
  audioFrequency,
  timer,
  nextTime = 0,
  lastFrame = performance.now(),
  scene = 0,
  noticeTimer;
const scenes = ["EMERGENCE", "MOTION", "ATTRACTION", "DISSOLVE"];
// Original two-bar phrases: a broken rhythm, a rounded bass and a clear lead.
const harmony = [
  { root: 40, tones: [64, 67, 71, 74, 78] },
  { root: 36, tones: [64, 67, 71, 74, 76] },
  { root: 33, tones: [64, 67, 69, 71, 76] },
  { root: 35, tones: [62, 66, 69, 71, 76] },
];
// [sixteenth-note position, chord degree, length in sixteenths, accent]
const motifs = [
  [[0,2,2,.88],[3,4,1,.55],[6,3,3,.85],[11,1,1,.58],[14,2,2,.76],[18,0,3,.92],[23,1,1,.5],[26,3,2,.78],[30,2,2,.64]],
  [[0,1,3,.86],[5,2,1,.6],[8,4,2,.79],[12,3,2,.7],[17,2,3,.9],[22,0,2,.66],[27,1,1,.52],[29,2,3,.8]],
  [[0,3,2,.82],[4,2,1,.5],[7,0,3,.9],[13,1,2,.7],[16,2,2,.88],[19,4,1,.52],[22,3,3,.78],[28,1,4,.72]],
  [[0,0,3,.9],[6,2,2,.72],[10,1,1,.54],[14,3,2,.84],[18,4,2,.8],[23,2,1,.52],[26,1,2,.68],[30,0,2,.85]],
  [[0,2,3,.84],[5,1,1,.53],[8,3,2,.8],[12,4,2,.65],[17,3,2,.88],[21,1,2,.7],[26,0,3,.86],[31,2,1,.5]],
  [[0,4,2,.78],[3,3,1,.54],[6,1,3,.92],[12,2,2,.72],[16,0,3,.85],[22,1,1,.56],[25,3,2,.8],[29,2,3,.7]],
];
const grooves = [
  { kicks:[0,6,10,16,22,27], snares:[4,12,20,28], hats:[2,6,8,10,14,18,22,24,26,30], opens:[14,30] },
  { kicks:[0,7,10,16,19,26,30], snares:[4,12,20,28], hats:[0,2,6,10,14,18,20,22,26,30], opens:[14] },
  { kicks:[0,5,11,16,23,26], snares:[4,12,20,28], hats:[2,6,10,12,14,18,22,26,30], opens:[30] },
  { kicks:[0,6,15,16,22,25,30], snares:[4,12,20,28], hats:[2,4,6,10,14,18,22,26,28,30], opens:[14,30] },
];
const bassPhrases = [
  [[0,0,2.4,.95],[6,0,1.3,.7],[10,7,2.4,.85],[15,12,.9,.55],[18,0,2.6,.9],[23,12,1.6,.72],[26,7,2.8,.82],[30,0,1.4,.6]],
  [[0,0,3,.95],[7,12,1.2,.7],[11,7,2.2,.84],[16,0,2.5,.9],[21,7,1.2,.64],[26,12,2,.76],[30,0,1.5,.62]],
  [[0,0,2.5,.96],[5,7,1.5,.7],[10,12,2,.82],[16,0,3,.94],[23,0,1.2,.66],[27,7,2,.8],[31,12,.8,.55]],
  [[0,0,2.4,.95],[6,12,1.4,.72],[14,7,1.6,.76],[18,0,2.4,.92],[22,7,1.5,.66],[25,12,2,.8],[30,0,1.3,.6]],
];
let melody = [], currentTheme = -1, currentGroove = -1;
function rand(n) {
  const x = Math.sin(n * 127.1 + state.seed * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
function differentPattern(previous, length, salt) {
  return previous < 0 ? Math.floor(rand(salt)*length)
    : (previous+1+Math.floor(rand(salt)*(length-1)))%length;
}
function newPattern() {
  currentTheme=differentPattern(currentTheme,motifs.length,7);
  currentGroove=differentPattern(currentGroove,grooves.length,19);
  melody=Array.from({length:4},(_,i)=>motifs[(currentTheme+i%2)%motifs.length].map(note=>[...note]));
}
newPattern();
function notify(text) {
  $("#notice").textContent = text;
  $("#notice").classList.add("show");
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("#notice").classList.remove("show"), 3500);
}
async function audio() {
  if (!ctx) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio)
      throw new Error(
        "This browser does not support Web Audio. Please use Chrome or Safari.",
      );
    ctx = new Audio();
    master = ctx.createGain();
    master.gain.value = (+$("#master").value / 100) * 0.65;
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 14;
    limiter.ratio.value = 5;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 6000;
    filter.Q.value = 0.5;
    filter.connect(master);
    master.connect(limiter);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    audioFrequency = new Uint8Array(analyser.frequencyBinCount);
    analyser.smoothingTimeConstant = 0.72;
    limiter.connect(analyser);
    analyser.connect(ctx.destination);
    delay = ctx.createDelay(2);
    delay.delayTime.value = (60 / state.bpm) * 0.75;
    feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    wet = ctx.createGain();
    wet.gain.value = $("#delay-enabled").checked ? state.delay : 0;
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.frequency.value = 2600;
    delay.connect(echoFilter);
    echoFilter.connect(feedback);
    feedback.connect(delay);
    echoFilter.connect(wet);
    wet.connect(master);
    voiceDucks = state.volumes.map(() => ctx.createGain());
    voiceBuses = state.volumes.map((v, i) => {
      const g = ctx.createGain();
      g.gain.value = state.muted[i] ? 0 : v;
      g.connect(voiceDucks[i]);
      voiceDucks[i].connect(filter);
      return g;
    });
    // Independent analysis branches do not change the audible signal path.
    voiceAnalysers = voiceDucks.map(bus => {
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      meter.smoothingTimeConstant = 0.6;
      bus.connect(meter);
      return meter;
    });
    voiceSpectra = voiceAnalysers.map(meter => new Uint8Array(meter.frequencyBinCount));
    voiceDucks[2].connect(delay);
    const room = ctx.createConvolver(),
      roomLevel = ctx.createGain();
    const impulse = ctx.createBuffer(
      2,
      Math.floor(ctx.sampleRate * 2.1),
      ctx.sampleRate,
    );
    for (let c = 0; c < 2; c++) {
      const d = impulse.getChannelData(c);
      for (let i = 0; i < d.length; i++)
        d[i] =
          (rand(i + c * 100003) - 0.5) *
          Math.exp((-i / ctx.sampleRate) * 3.4) *
          Math.min(1, i / (ctx.sampleRate * 0.025));
    }
    room.buffer = impulse;
    roomLevel.gain.value = 0.2;
    voiceDucks[2].connect(room);
    room.connect(roomLevel);
    roomLevel.connect(master);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state !== "running") await ctx.resume();
}
function envelope(t, peak, duration, attack = 0.008) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  return g;
}
function mark(voice, t, strength, kind = "note") {
  state.events.push({ voice, t, strength, kind });
  state.events.sort((a, b) => a.t - b.t);
}
function duckOnKick(t, accent) {
  if(!voiceDucks||state.muted[0])return;
  [1,2].forEach(i=>{
    const gain=voiceDucks[i].gain;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(1,t);
    gain.linearRampToValueAtTime(1-(i===1?.36:.2)*accent,t+.012);
    gain.exponentialRampToValueAtTime(1,t+.19);
  });
}
function pulse(t, soft = false, accent = 1, kind = "kick") {
  const type=soft?(kind==="open"?"open":"hat"):kind;
  if(type==="hat"||type==="open") {
    const n=ctx.createBufferSource();n.buffer=noise;
    const high=ctx.createBiquadFilter();high.type="highpass";high.frequency.value=8200;high.Q.value=.7;
    const duration=type==="open"?.17:.043;
    const gain=envelope(t,(type==="open"?.065:.055)*accent,duration,.001);
    n.connect(high);high.connect(gain);gain.connect(voiceBuses[0]);
    n.start(t);n.stop(t+duration+.01);
  } else if(type==="snare"||type==="rim") {
    const n=ctx.createBufferSource();n.buffer=noise;
    const band=ctx.createBiquadFilter();band.type="bandpass";band.frequency.value=type==="rim"?2300:1850;band.Q.value=.75;
    const gain=envelope(t,.21*accent,type==="rim"?.085:.19,.0015);
    n.connect(band);band.connect(gain);gain.connect(voiceBuses[0]);n.start(t);n.stop(t+.21);
    const tone=ctx.createOscillator();tone.type="triangle";
    tone.frequency.setValueAtTime(210,t);tone.frequency.exponentialRampToValueAtTime(135,t+.08);
    const body=envelope(t,.13*accent,.115,.002);
    tone.connect(body);body.connect(voiceBuses[0]);tone.start(t);tone.stop(t+.13);
    if(type==="snare") {
      const snap=ctx.createBufferSource();snap.buffer=noise;
      const high=ctx.createBiquadFilter();high.type="highpass";high.frequency.value=3700;
      const snapGain=envelope(t+.013,.065*accent,.055,.001);
      snap.connect(high);high.connect(snapGain);snapGain.connect(voiceBuses[0]);snap.start(t+.013);snap.stop(t+.08);
    }
  } else {
    const o=ctx.createOscillator();o.type="sine";
    o.frequency.setValueAtTime(166,t);o.frequency.exponentialRampToValueAtTime(44,t+.085);
    const gain=envelope(t,.78*accent,.31,.002);
    o.connect(gain);gain.connect(voiceBuses[0]);o.start(t);o.stop(t+.33);
    const click=ctx.createBufferSource();click.buffer=noise;
    const low=ctx.createBiquadFilter();low.frequency.value=2100;
    const clickGain=envelope(t,.042*accent,.018,.001);
    click.connect(low);low.connect(clickGain);clickGain.connect(voiceBuses[0]);click.start(t);click.stop(t+.025);
    duckOnKick(t,accent);
  }
  const strength=type==="kick"?.95:type==="snare"?.7:type==="rim"?.42:type==="open"?.25:.17;
  mark(0,t,strength*accent,type);
}
function bass(t, note, duration = .4, accent = 1) {
  const o=ctx.createOscillator();o.type="sawtooth";
  o.frequency.setValueAtTime(frequency(note)*1.018,t);o.frequency.exponentialRampToValueAtTime(frequency(note),t+.035);
  const sub=ctx.createOscillator();sub.frequency.value=frequency(note)/2;
  const sawLevel=ctx.createGain();sawLevel.gain.value=.3;
  const subLevel=ctx.createGain();subLevel.gain.value=.78;
  const tone=ctx.createBiquadFilter();tone.Q.value=2.1;
  tone.frequency.setValueAtTime(330+state.warmth*2500,t);
  tone.frequency.exponentialRampToValueAtTime(95+state.warmth*360,t+Math.min(duration,.23));
  const gain=envelope(t,.32*accent,duration,.006);
  o.connect(sawLevel);sawLevel.connect(tone);sub.connect(subLevel);subLevel.connect(tone);
  tone.connect(gain);gain.connect(voiceBuses[1]);o.start(t);sub.start(t);o.stop(t+duration+.025);sub.stop(t+duration+.025);
  mark(1,t,.65*accent,"bass");
}
function ether(t, note, duration = .7, accent = 1) {
  const notes=Array.isArray(note)?note:[note],chord=notes.length>1;
  notes.forEach((pitch,i)=>{
    const carrier=ctx.createOscillator(),mod=ctx.createOscillator(),depth=ctx.createGain(),pan=ctx.createStereoPanner();
    const f=frequency(pitch);
    carrier.type=chord?"sine":"triangle";carrier.frequency.value=f;carrier.detune.value=chord?(i-1)*4:0;
    mod.frequency.value=f*(chord?1.001:1.5);
    depth.gain.setValueAtTime(f*(chord?.018:.04+state.scatter*.28),t);
    depth.gain.exponentialRampToValueAtTime(.5,t+Math.min(duration,.36));
    mod.connect(depth);depth.connect(carrier.frequency);
    pan.pan.value=chord?(i-1)*.48:Math.sin(pitch*.53)*.45;
    const gain=envelope(t,(chord?.025:.135)*accent,duration,chord?.18:.006);
    carrier.connect(gain);gain.connect(pan);pan.connect(voiceBuses[2]);
    carrier.start(t);mod.start(t);carrier.stop(t+duration+.04);mod.stop(t+duration+.04);
  });
  mark(2,t,(chord?.24:.65)*accent,chord?"chord":"lead");
}
function schedule(step,t) {
  const bar=Math.floor(step/16)%32,s=step%16,phase=Math.floor(bar/8),local=bar%8;
  const beat=60/state.bpm,sixteenth=beat/4,p=(bar%2)*16+s;
  const intensity=[.58,.82,1,.7][phase]*(phase===3?1-local/10:1);
  const chord=harmony[Math.floor(bar/2)%harmony.length],groove=grooves[currentGroove];
  const onset=t+(s%2?sixteenth*.11:0),active=!(phase===3&&local>=6);
  const kicks=phase===0?[0,10,16,26]:groove.kicks;
  if((active&&kicks.includes(p))||(!active&&s===0&&bar%2===0))
    pulse(onset,false,intensity*(s===0?1:.78),"kick");
  if(active&&phase>0&&groove.snares.includes(p))
    pulse(onset+beat*.008,false,intensity*(s===12?1:.9),"snare");
  if(phase===0&&local>=4&&s===12)pulse(onset,false,intensity*.38,"rim");
  if(active&&(phase>0||local>=4)&&groove.hats.includes(p)) {
    const offbeat=s%4===2;
    if(offbeat||rand(step+55)<state.density*.75) {
      const open=groove.opens.includes(p)&&phase>0&&state.density>.3;
      pulse(onset,true,intensity*(offbeat?.85:.45),open?"open":"hat");
    }
  }
  // Short fills only at phrase endings, leaving the main groove recognisable.
  if(active&&phase===2&&local%4===3&&(s===13||s===15))
    pulse(onset,true,intensity*.48,"hat");
  if(active&&phase===2&&local%4===3&&s===14&&!kicks.includes(p))
    pulse(onset,false,intensity*.62,"kick");
  if(active&&phase>0&&local%2===1&&s===11&&state.density>.55)
    pulse(onset,false,intensity*.27,"rim");
  const bassNote=bassPhrases[currentGroove].find(note=>note[0]===p);
  if(bassNote&&bar>=2&&(active||s===0)&&(phase!==0||s===0)&&(phase!==3||local<4||s===0))
    bass(onset,chord.root+bassNote[1],sixteenth*bassNote[2],intensity*bassNote[3]);
  const phrase=melody[Math.floor(bar/2)%melody.length],event=phrase.find(note=>note[0]===p);
  if(event&&active) {
    const octave=phase===2&&local>=4&&p>=16&&event[1]<3?12:0;
    ether(onset,chord.tones[event[1]]+octave,sixteenth*event[2]*1.12,intensity*event[3]);
  }
  if(s===0&&bar%2===0&&(phase>0||bar%4===0))
    ether(t,[chord.tones[0]-12,chord.tones[1]-12,chord.tones[3]-12],beat*(phase===3?3.8:3.1),intensity*.8);
  if(s===0)filter.frequency.setTargetAtTime([3400,6500,9500,2600][phase]*(.7+state.pointer.x*.6),t,beat*1.5);
}

function scheduler() {
  if (!state.playing) return;
  if (nextTime < ctx.currentTime - 0.15) nextTime = ctx.currentTime + 0.02;
  while (nextTime < ctx.currentTime + 0.12) {
    if (!state.manual) schedule(state.step, nextTime);
    if (state.hover > 0.08 && state.step % 2 === 0 && !state.muted[0])
      pulse(nextTime, state.step % 4 !== 0, 0.45 + state.hover * 0.4);
    nextTime += 60 / state.bpm / 4;
    state.step++;
  }
}
async function play() {
  try {
    await audio();
    if (state.playing) {
      pause();
      return;
    }
    state.playing = true;
    master.gain.setTargetAtTime(
      (+$("#master").value / 100) * 0.65,
      ctx.currentTime,
      0.04,
    );
    nextTime = ctx.currentTime + 0.06;
    scheduler();
    timer = setInterval(scheduler, 25);
    updatePlay();
  } catch (e) {
    notify(e.message);
  }
}
function pause() {
  state.playing = false;
  clearInterval(timer);
  state.events = [];
  if (master) master.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
  updatePlay();
}
function updatePlay() {
  $("#play").setAttribute("aria-label", state.playing ? "Pause" : "Play");
  $("#play").classList.toggle("playing", state.playing);
  $("#play").title = state.playing ? "Pause" : "Play";
  $("#play-icon").textContent = state.playing ? "Ⅱ" : "▶";
  $("#play-text").textContent = state.playing ? "pause" : "play";
  $("#live-state").textContent = state.playing
    ? state.manual
      ? "MANUAL"
      : "LIVE"
    : "PAUSED";
}
function stop() {
  pause();
  state.step = 0;
  state.elapsed = 0;
  scene = 0;
  beatImpulse = 0;
  visualBreath = 0;
  visualLevels.fill(0);
  voiceResponse.fill(0);
  beatMotion.kick=beatMotion.snare=beatMotion.hat=beatMotion.twist=0;
  beatMotion.direction=1;beatMotion.serial=0;
  spectrumEnvelope.fill(0);
  resetParticleCloud();
  state.energy.fill(0);
  $("#time").textContent = "00:00";
  $("#composition-progress").style.width = "0%";
  $("#scene-label").textContent = "01 / EMERGENCE";
  $("#live-state").textContent = "IDLE";
}
$("#play").onclick = play;
$("#stop").onclick = stop;
$("#master").oninput = (e) => {
  if (master && state.playing)
    master.gain.setTargetAtTime(
      (e.target.value / 100) * 0.65,
      ctx.currentTime,
      0.05,
    );
};
$("#tempo").onchange = (e) => {
  state.bpm = clamp(Number(e.target.value) || 100, 55, 160);
  e.target.value = state.bpm;
  if (delay)
    delay.delayTime.setTargetAtTime(
      (60 / state.bpm) * 0.75,
      ctx.currentTime,
      0.3,
    );
};
$$("[data-volume]").forEach(
  (el) =>
    (el.oninput = () => {
      const i = +el.dataset.volume;
      state.volumes[i] = el.value / 100;
      if (voiceBuses)
        voiceBuses[i].gain.setTargetAtTime(
          state.muted[i] ? 0 : state.volumes[i],
          ctx.currentTime,
          0.08,
        );
    }),
);
$$(".voice-enabled").forEach(
  (el) =>
    (el.onchange = () => {
      const i = +el.dataset.index;
      state.muted[i] = !el.checked;
      el.closest(".voice").classList.toggle("muted", state.muted[i]);
      el.closest("label").title =
        ["Pulse", "Body", "Ether"][i] + (el.checked ? " on" : " off");
      if (voiceBuses)
        voiceBuses[i].gain.setTargetAtTime(
          el.checked ? state.volumes[i] : 0,
          ctx.currentTime,
          0.08,
        );
    }),
);
["density", "warmth", "scatter"].forEach(
  (id) => ($("#" + id).oninput = (e) => (state[id] = e.target.value / 100)),
);
$$(".voice-sliders input").forEach((el) =>
  el.addEventListener("input", () => (el.nextElementSibling.value = el.value)),
);
function updateDelay() {
  state.delay = +$("#delay").value / 100;
  $("#delay-value").value = $("#delay").value + "%";
  if (wet)
    wet.gain.setTargetAtTime(
      $("#delay-enabled").checked ? state.delay : 0,
      ctx.currentTime,
      0.15,
    );
}
$("#delay").oninput = updateDelay;
$("#delay-enabled").onchange = updateDelay;
$$(".param-control input").forEach((el) => {
  const sync = () => {
    const value = Number(el.value);
    el.closest("label").style.setProperty(
      "--value",
      (value - Number(el.min)) / (Number(el.max) - Number(el.min)),
    );
    el.closest("label").title = el.getAttribute("aria-label");
    el.setAttribute(
      "aria-valuetext",
      el.id === "tempo" ? value + " BPM" : value + "%",
    );
    if (el.id === "tempo") el.dispatchEvent(new Event("change"));
  };
  el.addEventListener("input", sync);
  sync();
});

$("#random").onclick = () => {
  state.seed = (Math.random() * 1e6) | 0;
  newPattern();
  state.energy = [0.15, 0.35, 0.45];
  $("#random").classList.add("reseeding");
};
async function manualNote(index, type = 2) {
  try {
    await audio();
    if (!state.playing) {
      await play();
    }
    const t = ctx.currentTime + 0.01;
    if (type === 0) pulse(t);
    else if (type === 1) bass(t, 40, 0.65);
    else ether(t, 64 + [0, 2, 3, 5, 7, 8, 10, 12][clamp(index, 0, 7)], 1.5);
  } catch (e) {
    notify(e.message);
  }
}
document.addEventListener("keydown", (e) => {
  if (
    ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.repeat
  )
    return;
  if (e.code === "Space") {
    if (e.target.tagName === "BUTTON") return;
    e.preventDefault();
    play();
  }
  const keys = ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK"];
  if (keys.includes(e.code)) manualNote(keys.indexOf(e.code));
  if (e.code === "KeyZ") manualNote(0, 0);
  if (e.code === "KeyX") manualNote(0, 1);
  if (e.code === "Escape") pause();
});
const canvas = $("#visual"),
  g = canvas.getContext("2d");
let w = 0, h = 0, dpr = 1, grain, seedTexture;
const visualLevels = [0, 0, 0];
const SPECTRAL_BINS = 128;
const spectrumEnvelope = new Float32Array(SPECTRAL_BINS);
const voiceResponse = [0, 0, 0];
const beatMotion = {kick:0, snare:0, hat:0, twist:0, direction:1, serial:0};
let beatImpulse = 0, visualBreath = 0, cursorInfluence = 0, lastPaint = 0;
const softPointer = { x: .5, y: .5 };
const cloud = { time: 0, bloom: 0, zoom: 1, beats: 0 };
// A thin 3D shell, with a few interior and free grains. Points persist through
// the whole performance: their movement comes from a field, never re-randomising.
const PARTICLE_COUNT = 15000;
const particleCloud = Array.from({length: PARTICLE_COUNT}, (_, i) => {
  const y=1-2*(i+.5)/PARTICLE_COUNT;
  const angle=i*Math.PI*(3-Math.sqrt(5));
  const ring=Math.sqrt(1-y*y);
  const loose=i%13===0;
  const thickness=i%11===0?.45+rand(i+2301)*.5:.985+rand(i+1301)*.03;
  const filament=i%5===0;
  let hx=Math.cos(angle)*ring*thickness,hy=y*thickness,hz=Math.sin(angle)*ring*thickness;
  if(filament) {
    // Narrow, irregular material ribbons become the dark folds seen in the reference.
    const band=Math.floor(i/5)%3,u=Math.floor(i/15)/Math.ceil(PARTICLE_COUNT/15)*Math.PI*2;
    const phase=band*2.094,latitude=.45*Math.sin(u*2+phase)+.22*Math.sin(u*3-phase*.7)+(band-1)*.12;
    const jitter=(rand(i+6301)-.5)*.014;
    const x=Math.cos(u)*Math.cos(latitude),yy=Math.sin(latitude),z=Math.sin(u)*Math.cos(latitude);
    const tilt=.55+band*.65;
    hx=x;hy=yy*Math.cos(tilt)-z*Math.sin(tilt)+jitter;hz=yy*Math.sin(tilt)+z*Math.cos(tilt);
  }
  const introAngle=rand(i+7301)*Math.PI*2;
  const introRadius=i%37===0?1+rand(i+8301)*.28:.1+Math.pow(rand(i+8301),1.15)*1.02;
  return {hx,hy,hz,x:hx,y:hy,z:hz,vx:0,vy:0,vz:0,
    introAngle,introRadius,introC:Math.cos(introAngle),introS:Math.sin(introAngle),
    size:.54+rand(i+3301)*.76,ink:rand(i+4301),phase:rand(i+5301)*Math.PI*2,
    loose,filament,rx:0,ry:0,rz:0,px:0,py:0,lastX:0,lastY:0,
    displayReady:false,shade:0,visible:true,drawSize:1};
});
function resetParticleCloud() {
  cloud.time=0;cloud.bloom=0;cloud.zoom=1;cloud.beats=0;
  for(const p of particleCloud) {
    p.x=p.hx;p.y=p.hy;p.z=p.hz;p.vx=p.vy=p.vz=0;p.displayReady=false;
  }
}

function resize() {
  const r = canvas.getBoundingClientRect();
  w = r.width;
  h = r.height;
  dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const n = document.createElement("canvas");
  n.width = 220;
  n.height = 220;
  const ng = n.getContext("2d");
  const pixels = ng.createImageData(220, 220);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = Math.random() * 255;
    pixels.data[i] = v;
    pixels.data[i + 1] = v;
    pixels.data[i + 2] = v;
    pixels.data[i + 3] = 62;
  }
  ng.putImageData(pixels, 0, 0);
  grain = g.createPattern(n, "repeat");
  const seed=document.createElement("canvas");seed.width=seed.height=128;
  const seedContext=seed.getContext("2d"),ink=seedContext.createImageData(128,128);
  for(let i=0;i<ink.data.length;i+=4) {
    const shade=9+Math.pow(Math.random(),3)*28;
    ink.data[i]=shade;ink.data[i+1]=shade+1;ink.data[i+2]=shade;ink.data[i+3]=255;
  }
  seedContext.putImageData(ink,0,0);seedTexture=g.createPattern(seed,"repeat");
  for(const p of particleCloud)p.displayReady=false;
}
new ResizeObserver(resize).observe(canvas);
canvas.addEventListener("pointermove", (e) => {
  const r = canvas.getBoundingClientRect();
  state.pointer = {
    x: clamp((e.clientX - r.left) / r.width, 0, 1),
    y: clamp((e.clientY - r.top) / r.height, 0, 1),
    active: true,
  };
  if (ctx) {
    filter.frequency.setTargetAtTime(
      700 + state.pointer.x * 9500,
      ctx.currentTime,
      0.2,
    );
    if ($("#delay-enabled").checked)
      wet.gain.setTargetAtTime(
        state.delay * (0.4 + state.pointer.y),
        ctx.currentTime,
        0.2,
      );
  }
});
canvas.addEventListener("pointerleave", () => {
  state.pointer.active = false;
  state.hover = 0;
});
canvas.addEventListener("pointercancel", () => {
  state.pointer.active = false;
  state.hover = 0;
});
canvas.addEventListener("pointerup", (e) => {
  if (e.pointerType === "touch") {
    state.pointer.active = false;
    state.hover = 0;
  }
});
canvas.addEventListener("pointerdown", (e) => {
  const r = canvas.getBoundingClientRect();
  state.pointer = {
    x: clamp((e.clientX - r.left) / r.width, 0, 1),
    y: clamp((e.clientY - r.top) / r.height, 0, 1),
    active: true,
  };
  manualNote(Math.floor(((e.clientX - r.left) / r.width) * 8));
});
// Independent voice analysis drives one translucent particle membrane.
function updateSpectralField(dt) {
  const playing=state.playing;
  const masterLevel=playing ? +$("#master").value/100 : 0;
  if (analyser && playing) analyser.getByteFrequencyData(audioFrequency);
  else if (audioFrequency) audioFrequency.fill(0);
  if (voiceAnalysers && playing) {
    voiceAnalysers.forEach((meter,i)=>meter.getByteFrequencyData(voiceSpectra[i]));
  }
  for(let i=0;i<3;i++) {
    let rms=0;
    if(playing && !state.muted[i] && voiceSpectra) {
      for(let bin=1;bin<128;bin++) rms+=(voiceSpectra[i][bin]/255)**2;
      rms=Math.sqrt(rms/127)*masterLevel;
    }
    const target=Math.max(rms,(!state.muted[i]?visualLevels[i]:0)*masterLevel);
    voiceResponse[i]+=(target-voiceResponse[i])*(1-Math.exp(-dt*(target>voiceResponse[i]?16:4.5)));
  }
  const nyquist=ctx?ctx.sampleRate/2:24000;
  for(let i=0;i<SPECTRAL_BINS;i++) {
    // Mirrored log-frequency mapping joins cleanly around the circular seam.
    const u=.5-.5*Math.cos(i/SPECTRAL_BINS*Math.PI*2);
    const hz=45*Math.pow(10000/45,u);
    const bin=audioFrequency?clamp(Math.round(hz/nyquist*audioFrequency.length),1,audioFrequency.length-1):0;
    const target=audioFrequency?Math.max(0,(audioFrequency[bin]/255-.12)/.88):0;
    const current=spectrumEnvelope[i];
    spectrumEnvelope[i]+=(target-current)*(1-Math.exp(-dt*(target>current?20:5)));
  }
}
// Read the audible timeline when the browser exposes it, rather than firing
// animation on the look-ahead scheduler's clock before sound reaches the output.
function audibleAudioTime(now) {
  if(typeof ctx.getOutputTimestamp==="function") {
    const stamp=ctx.getOutputTimestamp();
    if(stamp.contextTime>0&&stamp.performanceTime>0) {
      return clamp(stamp.contextTime+(now-stamp.performanceTime)/1000,0,ctx.currentTime);
    }
  }
  return Math.max(0,ctx.currentTime-(ctx.outputLatency||0));
}
function triggerDrumMotion(kind, strength) {
  if(strength<=.001)return;
  const power=clamp(strength,0,1.1);
  beatMotion.serial++;
  if(kind==="kick") {
    beatImpulse=Math.max(beatImpulse,power);
    beatMotion.kick=Math.max(beatMotion.kick,power);
    // The impact changes real particle velocity, not just the drawing's scale.
    for(const p of particleCloud) {
      const length=Math.max(Math.hypot(p.x,p.y,p.z),.2);
      const push=power*(p.loose?1.05:.75)/length;
      p.vx+=p.x*push;p.vy+=p.y*push;p.vz+=p.z*push;
    }
  } else if(kind==="snare"||kind==="rim") {
    beatMotion.direction*=-1;
    beatMotion.snare=Math.max(beatMotion.snare,power);
    beatMotion.twist=beatMotion.direction*power;
    for(const p of particleCloud) {
      const force=power*beatMotion.direction*(kind==="rim"?.45:.8);
      p.vx+=Math.sin(p.hy*3+p.hz*2)*force;
      p.vy+=Math.sin(p.hx*4-p.hz)*force*.25;
      p.vz+=Math.cos(p.hx*3+p.hy)*force*.55;
    }
  } else {
    beatMotion.hat=Math.max(beatMotion.hat,Math.min(1,power*3));
    const offset=beatMotion.serial%4;
    for(let i=offset;i<particleCloud.length;i+=4) {
      const p=particleCloud[i],force=power*(p.loose?.7:.3);
      p.vx+=Math.cos(p.phase+beatMotion.serial)*force;
      p.vy+=Math.sin(p.phase-beatMotion.serial)*force;
      p.vz+=Math.sin(p.phase*2+beatMotion.serial)*force;
    }
  }
}
// A spring-bound, three-dimensional flow lets the sphere fold and disperse,
// then gather again. Restoring forces and a soft boundary prevent runaway drift.
function stepParticleCloud(dt, activity, kick, bass, melody) {
  cloud.bloom+=(activity-cloud.bloom)*(1-Math.exp(-dt*1.6));
  cloud.time+=dt*(state.playing?.26+cloud.bloom*.52:.045);
  const t=cloud.time,bloom=cloud.bloom;
  const frequency=2.4+state.warmth*.7+bloom*.5;
  const force=.08+bloom*1.55+beatMotion.snare*.2;
  const spring=state.playing?2.6-bloom*2.1:4.5;
  const drag=Math.exp(-dt*1.9);
  const fine=melody*(.3+state.scatter*.6)+beatMotion.hat*.08;
  const ox=(Math.sin(t)+.7*Math.cos(t*.67))*.2;
  const oy=(Math.sin(t*.83)+.7*Math.cos(t*.91))*.2;
  const oz=(Math.sin(t*.71)+.7*Math.cos(t*.79))*.2;
  for(const p of particleCloud) {
    const x=p.x,y=p.y,z=p.z;
    const fx=Math.sin(z*frequency+t)+.7*Math.cos(y*frequency-t*.67)-ox;
    const fy=Math.sin(x*frequency+t*.83)+.7*Math.cos(z*frequency-t*.91)-oy;
    const fz=Math.sin(y*frequency+t*.71)+.7*Math.cos(x*frequency-t*.79)-oz;
    const tether=spring*(p.loose?.65:1);
    const distance=Math.hypot(x,y,z);
    const boundary=Math.max(0,distance-2)*3;
    const detail=fine*(p.loose?1.6:1);
    p.vx=(p.vx+(fx*force+(p.hx-x)*tether-x*boundary+detail*Math.sin(y*7+z*4+t))*dt)*drag;
    p.vy=(p.vy+(fy*force+(p.hy-y)*tether-y*boundary+detail*Math.sin(z*6-x*5-t*.8))*dt)*drag;
    p.vz=(p.vz+(fz*force+(p.hz-z)*tether-z*boundary+detail*Math.sin(x*7+y*5+t*.7))*dt)*drag;
    p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
  }
}
// The opening holds for two bars and dissolves over the next four bars.
// Musical beats keep this transition consistent when the tempo changes.
function introAmount(beats) {
  const progress=clamp((beats-8)/16,0,1);
  return 1-progress*progress*(3-2*progress);
}
function drawInk(t, dt) {
  if(w<1||h<1)return;
  updateSpectralField(dt);
  const [kick,bass,melody]=voiceResponse;
  let spectrum=0;
  for(const value of spectrumEnvelope)spectrum+=value;
  spectrum/=SPECTRAL_BINS;
  const output=state.playing?+$("#master").value/100:0;
  const audibleGain=output*Math.max(...state.volumes.map((volume,i)=>state.muted[i]?0:volume));
  const activity=audibleGain>.001?clamp(.4*clamp(audibleGain*2.5,0,1)+(kick+bass+melody)*2.8+spectrum*.65,0,1):0;
  stepParticleCloud(dt,activity,kick,bass,melody);
  const inset=clamp(w*.225,75,220),available=Math.max(100,w-inset*2);
  const radius=Math.min(available*.49,h*.365),cx=w*.5,cy=h*.49;
  const pulse=state.playing&&!state.muted[0]?visualBreath:0;
  const expansion=1+pulse*.2+bass*.035;
  const yaw=cloud.time*.11+beatMotion.twist*.065,pitch=.18+Math.sin(cloud.time*.23)*.12+beatMotion.snare*.035;
  const cosY=Math.cos(yaw),sinY=Math.sin(yaw),cosX=Math.cos(pitch),sinX=Math.sin(pitch);
  let centreX=0,centreY=0;
  for(const p of particleCloud) {
    const x=p.x*cosY+p.z*sinY,z=p.z*cosY-p.x*sinY;
    const y=p.y*cosX-z*sinX;
    p.rz=p.y*sinX+z*cosX;
    const perspective=4.8/(4.8+p.rz*.42);
    p.rx=x*perspective;p.ry=y*perspective;
    centreX+=p.rx;centreY+=p.ry;
  }
  centreX/=PARTICLE_COUNT;centreY/=PARTICLE_COUNT;
  let extent=1;
  for(const p of particleCloud) {
    p.rx-=centreX;p.ry-=centreY;
    if(!p.loose)extent=Math.max(extent,Math.abs(p.rx),Math.abs(p.ry));
  }
  const targetZoom=1.06/Math.max(1.06,extent);
  cloud.zoom+=(targetZoom-cloud.zoom)*(1-Math.exp(-dt*2.5));
  softPointer.x+=(state.pointer.x-softPointer.x)*(1-Math.exp(-dt*8));
  softPointer.y+=(state.pointer.y-softPointer.y)*(1-Math.exp(-dt*8));
  cursorInfluence+=((state.pointer.active?1:0)-cursorInfluence)*(1-Math.exp(-dt*7));
  const mouseX=softPointer.x*w,mouseY=softPointer.y*h,reach=clamp(radius*.4,40,120);
  const ease=1-Math.exp(-dt*(24+beatMotion.kick*65+beatMotion.snare*35)),bloom=cloud.bloom;
  const scale=radius*cloud.zoom*expansion;
  const intro=introAmount(cloud.beats);
  let hover=0;
  for(const p of particleCloud) {
    const ripple=.023*Math.sin(p.introAngle*7+p.introRadius*17-cloud.time*1.1)
      +.012*Math.sin(p.introAngle*19-p.introRadius*9+cloud.time*.7);
    const swirl=beatMotion.twist*.055*(.3+p.introRadius)+ripple*.3;
    const c=p.introC*Math.cos(swirl)-p.introS*Math.sin(swirl);
    const sn=p.introS*Math.cos(swirl)+p.introC*Math.sin(swirl);
    const spread=p.introRadius*(1+ripple)+beatMotion.hat*.007*Math.sin(p.phase);
    const introX=c*spread*radius*expansion+p.vx*radius*.025;
    const introY=sn*spread*radius*expansion*1.025+p.vy*radius*.025;
    let x=cx+p.rx*scale*(1-intro)+introX*intro;
    let y=cy+p.ry*scale*(1-intro)+introY*intro;
    const dx=x-mouseX,dy=y-mouseY,d2=dx*dx+dy*dy;
    if(d2<reach*reach) {
      const falloff=(1-d2/(reach*reach))**2;
      const push=radius*.27*cursorInfluence*falloff;
      const distance=Math.max(Math.sqrt(d2),reach*.16);
      x+=dx/distance*push;y+=dy/distance*push;
      if(!p.loose)hover=Math.max(hover,falloff);
    }
    if(!p.displayReady){p.px=x;p.py=y;p.displayReady=true;}
    p.lastX=p.px;p.lastY=p.py;
    p.px+=(x-p.px)*ease;p.py+=(y-p.py)*ease;
    const seam=Math.sin(p.hx*2.8+p.hy*2.1+p.hz*1.6+.3*Math.sin(p.hy*5+cloud.time*.4));
    const seam2=Math.sin(p.hz*3.8-p.hy*2.4+p.hx*1.1+cloud.time*.12);
    const strand=Math.max(Math.exp(-seam*seam*110),.8*Math.exp(-seam2*seam2*170));
    const front=clamp((1.5-p.rz)/3,0,1);
    const separation=clamp(bloom*1.8,0,1);
    const visibility=p.filament
      ?clamp((.06+bloom*1.45)*(.7+p.ink*.3),.04,1)
      :clamp(.65*(1-separation)+.07*separation+strand*(.16+separation*.45),.035,1);
    const edge=clamp((available*.53-Math.abs(p.px-cx))/24,0,1);
    const outerFade=clamp((1.28-p.introRadius)/.28,0,1);
    const openingInk=(.36+.5*Math.pow(Math.max(0,1-p.introRadius),.7)+p.ink*.12)*outerFade;
    const cloudInk=visibility*(.6+.4*front)*(p.filament?5.8:3.6+p.ink*1.3);
    p.visible=edge>.01&&(1-intro+outerFade*intro)>.01;
    p.shade=clamp(Math.floor((cloudInk*(1-intro)+openingInk*4.8*intro)
      *(1+beatMotion.kick*.6+beatMotion.snare*.18)*edge),0,4);
    p.drawSize=p.size*(.8+radius/550)*((.8+front*.35)*(1-intro)+(.9+p.ink*.35)*intro)
      *(1+beatMotion.kick*.32+beatMotion.hat*.08);
  }
  g.save();
  const echo=state.playing&&$("#delay-enabled").checked?state.delay*melody:0;
  // Only dots are drawn. Dense folds form their own dark, threadlike contours.
  for(let layer=0;layer<5;layer++) {
    g.beginPath();
    for(const p of particleCloud) {
      if(!p.visible||p.shade!==layer)continue;
      const size=p.drawSize*(layer===0?.8:1);
      g.rect(p.px,p.py,size,size);
    }
    g.fillStyle=`rgba(18,21,18,${[.24,.4,.58,.77,.95][layer]})`;g.fill();
    if(intro>.01) {
      g.beginPath();g.lineWidth=.5;g.strokeStyle=g.fillStyle;g.globalAlpha=intro*.65;
      for(let i=layer;i<particleCloud.length;i+=7) {
        const p=particleCloud[i];if(!p.visible||p.shade!==layer)continue;
        const length=p.drawSize*(1.2+Math.max(0,1-p.introRadius)*1.8);
        g.moveTo(p.px,p.py);g.lineTo(p.px+p.introC*length,p.py+p.introS*length);
      }
      g.stroke();g.globalAlpha=1;
    }
    if(echo<.005)continue;
    g.globalAlpha=echo*.4;g.beginPath();
    for(let i=layer;i<particleCloud.length;i+=9) {
      const p=particleCloud[i];if(!p.visible||p.shade!==layer)continue;
      const size=p.drawSize*.65;
      g.rect(p.px-(p.px-p.lastX)*7,p.py-(p.py-p.lastY)*7,size,size);
    }
    g.fill();g.globalAlpha=1;
  }
  // A small charcoal seed is visible only in the opening, over the particle mist.
  if(intro>.001) {
    const core=radius*(.12+.03*intro)*(1+pulse*.09);
    const dx=mouseX-cx,dy=mouseY-cy,distance=Math.max(1,Math.hypot(dx,dy));
    const contact=clamp(1-Math.abs(distance-core)/(core*1.3),0,1);
    g.globalAlpha=intro;g.fillStyle=seedTexture;g.beginPath();
    for(let i=0;i<=128;i++) {
      const a=i/128*Math.PI*2;
      const r=core*(1+.013*Math.sin(a*17+cloud.time*.4)+.007*Math.sin(a*29-cloud.time*.3));
      let x=cx+Math.cos(a)*r,y=cy+Math.sin(a)*r;
      const d2=(x-mouseX)**2+(y-mouseY)**2,reach=core*1.6;
      if(d2<reach*reach) {
        const press=(1-d2/(reach*reach))**2*core*.24*cursorInfluence*contact;
        x-=dx/distance*press;y-=dy/distance*press;
      }
      if(i===0)g.moveTo(x,y);else g.lineTo(x,y);
    }
    g.closePath();g.fill();
  }
  g.restore();
  state.hover=state.pointer.active?hover:0;
}

function frame(now) {
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  const t = now / 1000;
  if (state.playing) {
    state.elapsed += dt;
    $("#time").textContent = `${Math.floor(state.elapsed / 60)
      .toString()
      .padStart(2, "0")}:${Math.floor(state.elapsed % 60)
      .toString()
      .padStart(2, "0")}`;
    const audibleTime=audibleAudioTime(now);
    const musicalStep = Math.max(
      0,
      state.step - (nextTime - audibleTime) / (60 / state.bpm / 4),
    );
    cloud.beats=musicalStep/4;
    const pos = musicalStep % 512;
    scene = Math.floor(pos / 128);
    $("#composition-progress").style.width = (pos / 512) * 100 + "%";
    $("#scene-label").textContent = state.manual
      ? "MANUAL PERFORMANCE"
      : `0${scene + 1} / ${scenes[scene]}`;
    while (state.events.length && state.events[0].t <= audibleTime) {
      const event = state.events.shift();
      if (!state.muted[event.voice]) {
        state.energy[event.voice] = Math.max(
          state.energy[event.voice],
          event.strength * state.volumes[event.voice],
        );
        if(event.voice===0) {
          const gain=state.volumes[0]*(+$("#master").value/100);
          triggerDrumMotion(event.kind,event.strength*gain*2);
        }
      }
    }
  }
  beatImpulse*=Math.exp(-dt*7);
  visualBreath+=(beatImpulse-visualBreath)*(1-Math.exp(-dt*36));
  beatMotion.kick*=Math.exp(-dt*8);
  beatMotion.snare*=Math.exp(-dt*10);
  beatMotion.hat*=Math.exp(-dt*19);
  beatMotion.twist*=Math.exp(-dt*9);
  state.energy = state.energy.map((e) => e * Math.exp(-dt * 3.8));
  visualLevels.forEach(
    (v, i) =>
      (visualLevels[i] +=
        (state.energy[i] - v) * (1 - Math.exp(-dt * (i === 0 ? 9 : 2.5)))),
  );
  if (now - lastPaint >= 1000 / 60) {
    const paintDt = Math.min((now - lastPaint) / 1000, 0.06);
    lastPaint = now;
    g.clearRect(0, 0, w, h);
    drawInk(t, paintDt);
    g.globalAlpha = 0.17;
    g.fillStyle = grain;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
document.addEventListener("visibilitychange", () => {
  lastFrame = performance.now();
});
