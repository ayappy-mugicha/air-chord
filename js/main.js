/* ============================================================
   air-chord — Gesture Synth
   左手=コード（度数・倒し・ミュート） / 右手=キー・音量・ストラム・修飾
   初期化・カメラ・描画・状態管理（コード計算/判定/音/録画は各モジュール）
   ============================================================ */
import { KEY_PCS, pcName, chordFor } from "./chord.js";
import { gestureValue, fingersFromLandmarks, tiltFromLandmarks } from "./gesture.js";
import { ensureAudio, applyVolume, connectMic, getMicGain, playChord, stopVoices } from "./audio.js";
import { startRecording, stopRecording, isRecording } from "./recorder.js";

// ---------- 状態 ----------
const state = {
  sound: "piano",
  baseKeyPc: 0,          // ラッチされたキー（初期C）
  leftDegree: 0,         // 0=グー/なし（ミュート）, 1〜6
  leftPresent: false,
  rightPresent: false,
  tilt: "straight",
  modifier: 0,           // 0=なし, 1=+1キー, 2=-1キー, 3=7度, 4=7th
  volume: 0.7,
  chord: null,           // 現在のコード（chordFor結果）or null
  chordSig: "",
};
const TUNING = {
  gestureHoldMs: 120,    // 指の形の安定化
  tiltHoldMs: 150,
  modifierHoldMs: 100,
  keyHoldMs: 400,        // キー選択の静止保持
  keyStillSpeed: 0.35,   // これ以下（画面高さ/秒）なら静止とみなす
  handLostMs: 350,       // 手が見失われてからミュートするまで
  strumSpeed: 1.1,       // 下振り判定の速さ（画面高さ/秒）
  strumCooldownMs: 350,
};

// ---------- 安定化（候補が一定時間続いたら確定） ----------
function makeStabilizer(initial){
  return { value: initial, candidate: initial, since: 0,
    update(candidate, now, holdMs){
      if (candidate !== this.candidate){ this.candidate = candidate; this.since = now; }
      if (candidate !== this.value && now - this.since >= holdMs){
        this.value = candidate; return true;
      }
      return false;
    } };
}
const leftStab  = makeStabilizer(0);
const tiltStab  = makeStabilizer("straight");
const modStab   = makeStabilizer(0);

function setVolume(v){
  state.volume = Math.min(1, Math.max(0, v));
  applyVolume(state.volume);
  document.getElementById("volLabel").textContent = Math.round(state.volume * 100) + "%";
  document.getElementById("volFill").style.width = (state.volume * 100) + "%";
}

// 現在の状態からコードを再計算し、変わったら1回鳴らす／ミュートする
function refreshChord(playOnChange){
  const muted = state.leftDegree === 0;
  let chord = null, effKeyPc = state.baseKeyPc, degree = state.leftDegree;
  if (!muted){
    if (state.modifier === 1) effKeyPc = (state.baseKeyPc + 1) % 12;
    if (state.modifier === 2) effKeyPc = (state.baseKeyPc + 11) % 12;
    if (state.modifier === 3) degree = 7;
    chord = chordFor(effKeyPc, degree, state.tilt, state.modifier === 4);
  }
  const sig = muted ? "mute" : chord.name + "|" + state.sound;
  const changed = sig !== state.chordSig;
  state.chord = chord; state.chordSig = sig;
  state.effKeyPc = effKeyPc; state.effDegree = muted ? 0 : degree;
  updateReadout();
  if (changed){
    if (muted) stopVoices(0.15);
    else if (playOnChange) playChord(state.chord, state.sound, 0.8);
  }
}

function updateReadout(){
  document.getElementById("chordName").textContent =
    state.chord ? state.chord.name : (state.leftPresent ? "ミュート" : "—");
  document.getElementById("keyLabel").textContent =
    pcName(state.effKeyPc != null ? state.effKeyPc : state.baseKeyPc) +
    (state.modifier === 1 || state.modifier === 2 ? "（修飾中）" : "");
  document.getElementById("degreeLabel").textContent =
    state.effDegree ? state.effDegree + "度" : "—";
  const modText = {0:"",1:"右1本: キー+1半音　",2:"右2本: キー−1半音　",
                   3:"右3本: 7度に上書き　",4:"右4本: セブンス追加　"}[state.modifier];
  document.getElementById("modifierLabel").textContent = modText;
  document.getElementById("handStatus").textContent =
    !state.leftPresent && !state.rightPresent ? "手が検出されていません" :
    "左手（コード）" + (state.leftPresent ? "検出中" : "なし") +
    " / 右手（キー・音量）" + (state.rightPresent ? "検出中" : "なし");
}

// ---------- カメラ・マイク許可 ----------
let camStream = null, micStream = null;
const video = document.getElementById("cam");

async function refreshPermStates(){
  const show = async (name, id) => {
    try {
      const st = await navigator.permissions.query({ name });
      document.getElementById(id).textContent =
        { granted: "許可", denied: "拒否", prompt: "未要求" }[st.state] || st.state;
      st.onchange = refreshPermStates;
    } catch (e) {
      document.getElementById(id).textContent = "取得不可";
    }
  };
  if (navigator.permissions) { show("camera", "camPerm"); show("microphone", "micPerm"); }
}

async function startCameraMic(){
  ensureAudio();
  const errBox = document.getElementById("permError");
  const status = document.getElementById("streamStatus");
  errBox.textContent = "";
  document.getElementById("deniedHelp").style.display = "none";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    errBox.textContent = "getUserMedia が使えません（HTTPSまたはlocalhostで開いてください）";
    return;
  }
  // まずカメラ＋マイクを同時に要求し、失敗したらカメラのみで再試行する
  if (!camStream){
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      attachStreams(stream);
    } catch (e1) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
          audio: false,
        });
        attachStreams(stream);
        errBox.textContent = "マイクは取得できませんでした（" + e1.name + ": " + e1.message +
          "）。カメラのみで開始します。歌声なしで録画できます。";
        if (e1.name === "NotAllowedError")
          document.getElementById("deniedHelp").style.display = "block";
      } catch (e2) {
        errBox.textContent = "カメラを取得できませんでした（" + e2.name + ": " + e2.message + "）";
        status.textContent = "開始できませんでした";
        if (e2.name === "NotAllowedError")
          document.getElementById("deniedHelp").style.display = "block";
        refreshPermStates();
        return;
      }
    }
  } else if (!micStream){
    // カメラ開始済みでマイクだけ無い場合はマイクを追加要求
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      attachMic(stream);
      status.innerHTML = '<span class="ok">カメラ・マイク開始済み</span>';
    } catch (e) {
      errBox.textContent = "マイクを取得できませんでした（" + e.name + ": " + e.message + "）";
      if (e.name === "NotAllowedError")
        document.getElementById("deniedHelp").style.display = "block";
    }
  }
  refreshPermStates();
}
function attachStreams(stream){
  const vTracks = stream.getVideoTracks(), aTracks = stream.getAudioTracks();
  camStream = new MediaStream(vTracks);
  video.srcObject = camStream;
  video.play().catch(() => {});
  if (aTracks.length) attachMic(new MediaStream(aTracks));
  document.getElementById("streamStatus").innerHTML =
    '<span class="ok">カメラ' + (aTracks.length ? "・マイク" : "のみ") + "開始済み</span>";
  document.getElementById("recBtn").disabled = false;
  startHandTracking();
}
function attachMic(stream){
  micStream = stream;
  connectMic(stream);
  applyMicMix();
}
function applyMicMix(){
  const gain = getMicGain();
  if (gain) gain.gain.value =
    document.getElementById("micMix").checked ? 1 : 0;
}

// ---------- 手の追跡とジェスチャー処理 ----------
let hands = null, trackingStarted = false, sendBusy = false;
let latestHands = [];   // [{side:"left"|"right", lm:[...]}]
let lastRightWrist = null, lastRightTime = 0, lastStrumAt = 0;
let keyCandidate = 0, keyCandidateSince = 0;

function startHandTracking(){
  if (trackingStarted) return;
  trackingStarted = true;
  if (typeof Hands === "undefined"){
    document.getElementById("permError").textContent =
      "MediaPipe Hands を読み込めませんでした（ネットワークを確認してください）";
    return;
  }
  hands = new Hands({ locateFile: f =>
    "https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/" + f });
  hands.setOptions({
    maxNumHands: 2, modelComplexity: 1,
    minDetectionConfidence: 0.6, minTrackingConfidence: 0.5,
    selfieMode: false,
  });
  hands.onResults(onHandResults);
  const loop = async () => {
    requestAnimationFrame(loop);
    if (sendBusy || video.readyState < 2) return;
    sendBusy = true;
    try { await hands.send({ image: video }); } catch (e) { /* 次フレームで再試行 */ }
    sendBusy = false;
  };
  requestAnimationFrame(loop);
  requestAnimationFrame(drawStage);
}

function onHandResults(results){
  const swap = document.getElementById("swapHands").checked;
  latestHands = [];
  const lms = results.multiHandLandmarks || [];
  const handed = results.multiHandedness || [];
  for (let i = 0; i < lms.length; i++){
    // MediaPipeのラベルは鏡像前提のため、本人の左右と逆になる場合がある。
    // 既定ではラベルを反転して本人の左右とし、合わない場合は入れ替えスイッチで直す。
    let side = handed[i] && handed[i].label === "Left" ? "right" : "left";
    if (swap) side = side === "left" ? "right" : "left";
    latestHands.push({ side, lm: lms[i] });
  }
  processGestures(performance.now());
}

function processGestures(now){
  const left  = latestHands.find(h => h.side === "left");
  const right = latestHands.find(h => h.side === "right");
  state.leftPresent = !!left;
  state.rightPresent = !!right;

  // --- 左手: 度数と倒し ---
  const leftValue = left ? gestureValue(fingersFromLandmarks(left.lm)) : 0;
  const leftHold = left ? TUNING.gestureHoldMs : TUNING.handLostMs;
  if (leftStab.update(leftValue, now, leftHold)){
    state.leftDegree = leftStab.value;
    if (state.leftDegree === 0) state.modifier = 0, modStab.value = 0, modStab.candidate = 0;
    refreshChord(true);
  }
  if (left && state.leftDegree > 0){
    if (tiltStab.update(tiltFromLandmarks(left.lm, "left"), now, TUNING.tiltHoldMs)){
      state.tilt = tiltStab.value;
      refreshChord(true);
    }
  }

  // --- 右手 ---
  if (right){
    const fingers = fingersFromLandmarks(right.lm);
    const value = gestureValue(fingers);
    const wrist = right.lm[0];
    // 手首の速さ（画面高さ/秒）
    let speed = 0, vy = 0;
    if (lastRightWrist && now > lastRightTime){
      const dt = (now - lastRightTime) / 1000;
      vy = (wrist.y - lastRightWrist.y) / dt;
      speed = Math.hypot(wrist.x - lastRightWrist.x, wrist.y - lastRightWrist.y) / dt;
    }
    lastRightWrist = { x: wrist.x, y: wrist.y }; lastRightTime = now;

    if (state.leftDegree === 0){
      // 左グー中のみ: 静止保持でキー選択（ラッチ）。左手が映っていない間は選ばない
      if (left && value >= 1 && value <= 6 && speed < TUNING.keyStillSpeed){
        if (value !== keyCandidate){ keyCandidate = value; keyCandidateSince = now; }
        else if (now - keyCandidateSince >= TUNING.keyHoldMs){
          const pc = KEY_PCS[value - 1];
          if (pc !== state.baseKeyPc){ state.baseKeyPc = pc; refreshChord(false); }
        }
      } else {
        keyCandidate = 0;
      }
      if (state.modifier !== 0){ state.modifier = 0; refreshChord(false); }
    } else {
      // コード表示中: 右1〜4本は修飾（出している間だけ）
      const mod = (value >= 1 && value <= 4) ? value : 0;
      if (modStab.update(mod, now, TUNING.modifierHoldMs)){
        state.modifier = modStab.value;
        refreshChord(true);
      }
      keyCandidate = 0;
    }

    // グーの高さで音量（グーをやめたら保持）
    if (value === 0){
      const v = (0.85 - wrist.y) / (0.85 - 0.15);
      setVolume(state.volume + (Math.min(1, Math.max(0, v)) - state.volume) * 0.35);
    }

    // パーの下振りで弾き直し
    if (value === 5 && vy > TUNING.strumSpeed &&
        now - lastStrumAt > TUNING.strumCooldownMs && state.chord){
      lastStrumAt = now;
      playChord(state.chord, state.sound, Math.min(1, 0.35 + vy / 3));
    }
  } else {
    lastRightWrist = null;
    keyCandidate = 0;
    if (state.leftDegree > 0 && state.modifier !== 0){
      if (modStab.update(0, now, TUNING.handLostMs)){
        state.modifier = 0; refreshChord(true);
      }
    }
  }
  updateReadout();
}

// ---------- 描画（録画にもそのまま使う） ----------
const stage = document.getElementById("stage");
const sctx = stage.getContext("2d");
function drawStage(){
  requestAnimationFrame(drawStage);
  const W = stage.width, H = stage.height;
  sctx.fillStyle = "#000"; sctx.fillRect(0, 0, W, H);
  let scale = 1, offX = 0, offY = 0, vw = W, vh = H;
  if (video.readyState >= 2 && video.videoWidth){
    vw = video.videoWidth; vh = video.videoHeight;
    scale = Math.max(W / vw, H / vh);
    offX = (W - vw * scale) / 2; offY = (H - vh * scale) / 2;
    sctx.save();
    sctx.translate(W, 0); sctx.scale(-1, 1);   // 鏡像表示
    sctx.drawImage(video, offX, offY, vw * scale, vh * scale);
    sctx.restore();
  } else {
    sctx.fillStyle = "#8b949e"; sctx.font = "28px sans-serif";
    sctx.textAlign = "center";
    sctx.fillText("「カメラとマイクを許可する」を押してください", W / 2, H / 2);
  }
  const px = lm => W - (lm.x * vw * scale + offX);
  const py = lm => lm.y * vh * scale + offY;
  for (const hand of latestHands){
    sctx.fillStyle = "#ffffff";
    for (const lm of hand.lm){
      sctx.beginPath(); sctx.arc(px(lm), py(lm), 6, 0, Math.PI * 2); sctx.fill();
    }
    const wrist = hand.lm[0];
    sctx.font = "bold 26px sans-serif"; sctx.textAlign = "center";
    sctx.fillStyle = hand.side === "left" ? "#58a6ff" : "#f0b429";
    sctx.fillText(hand.side === "left" ? "左手・コード" : "右手・キー",
                  px(wrist), py(wrist) + 44);
  }
  // コード名など（録画画面に入る）
  sctx.textAlign = "left";
  sctx.fillStyle = "rgba(0,0,0,0.45)";
  sctx.fillRect(0, 0, W, 118);
  sctx.fillStyle = "#ffffff";
  sctx.font = "bold 72px sans-serif";
  sctx.fillText(state.chord ? state.chord.name : "—", 28, 84);
  sctx.font = "30px sans-serif";
  const keyText = "Key " + pcName(state.effKeyPc != null ? state.effKeyPc : state.baseKeyPc);
  const degText = state.effDegree ? " / " + state.effDegree + "度" : "";
  const modText = {0:"",1:" / キー+1",2:" / キー−1",3:" / 7度",4:" / 7th"}[state.modifier];
  sctx.fillText(keyText + degText + modText, 320, 80);
  if (isRecording()){
    sctx.fillStyle = "#f85149"; sctx.font = "bold 30px sans-serif";
    sctx.textAlign = "right"; sctx.fillText("● REC", W - 28, 56);
  }
}

// ---------- UI配線 ----------
document.getElementById("allowBtn").addEventListener("click", startCameraMic);
document.getElementById("micMix").addEventListener("change", applyMicMix);
document.getElementById("recBtn").addEventListener("click", () => {
  if (isRecording()) stopRecording();
  else startRecording();
});
function setSound(name){
  state.sound = name;
  document.querySelectorAll(".soundBtn").forEach(b =>
    b.classList.toggle("active", b.dataset.sound === name));
  ensureAudio();
  state.chordSig = "";            // 音色変更で鳴らし直す
  refreshChord(true);
}
document.querySelectorAll(".soundBtn").forEach(b =>
  b.addEventListener("click", () => setSound(b.dataset.sound)));
window.addEventListener("keydown", e => {
  if (e.key === "1") setSound("piano");
  else if (e.key === "2") setSound("synth");
  else if (e.key === "3") setSound("guitar");
});
setVolume(state.volume);
refreshChord(false);
refreshPermStates();
requestAnimationFrame(drawStage);
