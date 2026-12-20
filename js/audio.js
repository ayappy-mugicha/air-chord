// 音色合成（Web Audio）。ピアノ／シンセ／ギター風と録音ミックスへの接続
let audioCtx = null, masterGain = null, recDest = null, micGain = null;
let voices = []; // {gain, oscs:[], type}
let micSource = null;
let currentVolume = 0.7; // 初期音量（main.js側の初期音量と同値）

export function getAudioContext(){ return audioCtx; }
export function getRecordDestination(){ return recDest; }
export function getMicGain(){ return micGain; }

export function ensureAudio(){
  if (audioCtx) { if (audioCtx.state === "suspended") audioCtx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AC();
  masterGain = audioCtx.createGain();
  masterGain.gain.value = currentVolume;
  masterGain.connect(audioCtx.destination);
  recDest = audioCtx.createMediaStreamDestination();
  masterGain.connect(recDest);           // シンセ音を録音ミックスへ
  micGain = audioCtx.createGain();
  micGain.gain.value = 1;
  micGain.connect(recDest);              // 歌声は録音ミックスのみ（スピーカーへ出さない）
}
export function applyVolume(v){
  currentVolume = v;
  if (masterGain) masterGain.gain.setTargetAtTime(v, audioCtx.currentTime, 0.03);
}
export function connectMic(stream){
  ensureAudio();
  if (micSource) { try { micSource.disconnect(); } catch(e){} }
  micSource = audioCtx.createMediaStreamSource(stream);
  micSource.connect(micGain);
}
const mfreq = m => 440 * Math.pow(2, (m - 69) / 12);

export function stopVoices(fadeSec){
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  for (const v of voices){
    try {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.linearRampToValueAtTime(0, t + fadeSec);
      v.oscs.forEach(o => { try { o.stop(t + fadeSec + 0.05); } catch(e){} });
    } catch(e){}
  }
  voices = [];
}

export function playChord(chord, sound, strength){
  if (!audioCtx || !chord) return;
  const vel = Math.min(1, Math.max(0.15, strength == null ? 0.8 : strength));
  const notes = chord.midiNotes;
  if (sound === "synth"){
    stopVoices(0.35); // クロスフェード
    const t = audioCtx.currentTime;
    for (const m of notes.concat([notes[0] + 12])){
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16 * vel, t + 0.25);
      const filter = audioCtx.createBiquadFilter();
      filter.type = "lowpass"; filter.frequency.value = 1300; filter.Q.value = 0.4;
      const oscs = [-6, 6].map(det => {
        const o = audioCtx.createOscillator();
        o.type = "sawtooth"; o.frequency.value = mfreq(m); o.detune.value = det;
        o.connect(filter); o.start(t); return o;
      });
      filter.connect(g); g.connect(masterGain);
      voices.push({ gain: g, oscs, type: "synth" });
    }
  } else if (sound === "piano"){
    stopVoices(0.08);
    const t0 = audioCtx.currentTime;
    for (const m of notes.concat([notes[0] + 12])){
      const g = audioCtx.createGain();
      const peak = 0.30 * vel;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + 2.6);
      const filter = audioCtx.createBiquadFilter();
      filter.type = "lowpass"; filter.frequency.value = 3200;
      const oscs = [[1, "triangle", 1], [2, "sine", 0.45], [3, "sine", 0.15]].map(([mult, type, amp]) => {
        const o = audioCtx.createOscillator();
        o.type = type; o.frequency.value = mfreq(m) * mult;
        const og = audioCtx.createGain(); og.gain.value = amp;
        o.connect(og); og.connect(filter); o.start(t0); o.stop(t0 + 2.8);
        return o;
      });
      filter.connect(g); g.connect(masterGain);
      voices.push({ gain: g, oscs, type: "piano" });
    }
  } else { // guitar: 低音から少しずらして弾く
    stopVoices(0.08);
    const t0 = audioCtx.currentTime;
    const seq = [notes[0] - 12].concat(notes, [notes[0] + 12]);
    seq.forEach((m, i) => {
      const t = t0 + i * 0.045;
      const g = audioCtx.createGain();
      const peak = 0.26 * vel;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 1.9);
      const filter = audioCtx.createBiquadFilter();
      filter.type = "lowpass"; filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(3600, t);
      filter.frequency.exponentialRampToValueAtTime(700, t + 1.2);
      const oscs = ["sawtooth", "square"].map(type => {
        const o = audioCtx.createOscillator();
        o.type = type; o.frequency.value = mfreq(m);
        const og = audioCtx.createGain(); og.gain.value = type === "sawtooth" ? 0.7 : 0.3;
        o.connect(og); og.connect(filter); o.start(t); o.stop(t + 2.0);
        return o;
      });
      filter.connect(g); g.connect(masterGain);
      voices.push({ gain: g, oscs, type: "guitar" });
    });
  }
}
