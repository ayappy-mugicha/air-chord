// 録画（映像＋音声ミックス）と音声書き出し（WAV / MP3）
import { ensureAudio, getAudioContext, getRecordDestination } from "./audio.js";

let videoRecorder = null, audioRecorder = null;
let videoChunks = [], audioChunks = [], recStartedAt = 0, recTimer = null;

function pickMime(candidates){
  for (const m of candidates) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
  return "";
}
export function startRecording(){
  ensureAudio();
  const canvas = document.getElementById("stage");
  const canvasStream = canvas.captureStream(30);
  const tracks = canvasStream.getVideoTracks().concat(getRecordDestination().stream.getAudioTracks());
  const videoMime = pickMime([
    "video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4",
    "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]);
  const audioMime = pickMime(["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]);
  videoChunks = []; audioChunks = [];
  videoRecorder = new MediaRecorder(new MediaStream(tracks),
    videoMime ? { mimeType: videoMime, videoBitsPerSecond: 6_000_000 } : undefined);
  audioRecorder = new MediaRecorder(getRecordDestination().stream,
    audioMime ? { mimeType: audioMime } : undefined);
  videoRecorder.ondataavailable = e => { if (e.data.size) videoChunks.push(e.data); };
  audioRecorder.ondataavailable = e => { if (e.data.size) audioChunks.push(e.data); };
  videoRecorder.onstop = finishRecording;
  videoRecorder.start(250); audioRecorder.start(250);
  recStartedAt = Date.now();
  const btn = document.getElementById("recBtn");
  btn.textContent = "■ 録画停止"; btn.classList.add("recording");
  document.getElementById("recIndicator").style.display = "inline";
  document.getElementById("downloads").style.display = "none";
  recTimer = setInterval(() => {
    const s = Math.floor((Date.now() - recStartedAt) / 1000);
    document.getElementById("recTime").textContent =
      Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }, 500);
}
export function stopRecording(){
  if (videoRecorder && videoRecorder.state !== "inactive") videoRecorder.stop();
  if (audioRecorder && audioRecorder.state !== "inactive") audioRecorder.stop();
  clearInterval(recTimer);
  const btn = document.getElementById("recBtn");
  btn.textContent = "● 録画開始"; btn.classList.remove("recording");
  document.getElementById("recIndicator").style.display = "none";
}
async function finishRecording(){
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const box = document.getElementById("downloads");
  box.innerHTML = ""; box.style.display = "flex";
  const addLink = (blob, filename, label) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename;
    a.textContent = "⬇ " + label;
    box.appendChild(a);
  };
  const vType = videoRecorder.mimeType || "video/webm";
  const vExt = vType.includes("mp4") ? "mp4" : "webm";
  addLink(new Blob(videoChunks, { type: vType }),
          `air-chord-${stamp}.${vExt}`, `動画を保存（${vExt.toUpperCase()}）`);
  // 音声: デコードしてWAV/MP3へ
  try {
    const aType = audioRecorder.mimeType || "audio/webm";
    const buf = await getAudioContext().decodeAudioData(
      await new Blob(audioChunks, { type: aType }).arrayBuffer());
    addLink(encodeWav(buf), `air-chord-${stamp}.wav`, "音声を保存（WAV）");
    const mp3 = encodeMp3(buf);
    if (mp3) addLink(mp3, `air-chord-${stamp}.mp3`, "音声を保存（MP3）");
    else box.insertAdjacentHTML("beforeend",
      '<span class="status">MP3変換ライブラリが読み込めなかったためMP3は作れませんでした</span>');
  } catch (e) {
    box.insertAdjacentHTML("beforeend",
      '<span class="status err">音声の変換に失敗しました: ' + e.name + " " + e.message + "</span>");
  }
}
function encodeWav(buffer){
  const ch = Math.min(2, buffer.numberOfChannels), rate = buffer.sampleRate;
  const len = buffer.length * ch * 2 + 44;
  const out = new DataView(new ArrayBuffer(len));
  const wstr = (off, s) => { for (let i = 0; i < s.length; i++) out.setUint8(off + i, s.charCodeAt(i)); };
  wstr(0, "RIFF"); out.setUint32(4, len - 8, true); wstr(8, "WAVEfmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true);
  out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  wstr(36, "data"); out.setUint32(40, len - 44, true);
  const chans = []; for (let c = 0; c < ch; c++) chans.push(buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < buffer.length; i++) for (let c = 0; c < ch; c++){
    const s = Math.max(-1, Math.min(1, chans[c][i]));
    out.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true); off += 2;
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}
function encodeMp3(buffer){
  if (typeof lamejs === "undefined") return null;
  const ch = Math.min(2, buffer.numberOfChannels), rate = buffer.sampleRate;
  const enc = new lamejs.Mp3Encoder(ch, rate, 192);
  const to16 = data => {
    const a = new Int16Array(data.length);
    for (let i = 0; i < data.length; i++){
      const s = Math.max(-1, Math.min(1, data[i]));
      a[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    } return a;
  };
  const left = to16(buffer.getChannelData(0));
  const right = ch > 1 ? to16(buffer.getChannelData(1)) : null;
  const parts = [];
  for (let i = 0; i < left.length; i += 1152){
    const l = left.subarray(i, i + 1152);
    const r = right ? right.subarray(i, i + 1152) : null;
    const d = right ? enc.encodeBuffer(l, r) : enc.encodeBuffer(l);
    if (d.length) parts.push(new Uint8Array(d));
  }
  const end = enc.flush(); if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: "audio/mpeg" });
}


export function isRecording(){
  return !!(videoRecorder && videoRecorder.state === "recording");
}
