// コード計算・ジェスチャー判定の純粋ロジックのテスト（ブラウザ不要）
// 実行: npm test （または node --test）
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEY_PCS, pcName, chordFor } from "../js/chord.js";
import { gestureValue, fingersFromLandmarks, tiltFromLandmarks } from "../js/gesture.js";

test("キーC 度数1〜6 × 傾き3種（要件表どおり）", () => {
  const expected = {
    straight: ["C", "Dm", "Em", "F", "G", "Am"],
    in:       ["C", "D",  "E",  "F", "G", "A"],
    out:      ["Cm", "Dm", "Em", "Fm", "Gm", "Am"],
  };
  for (const tilt of ["straight", "in", "out"]) {
    for (let degree = 1; degree <= 6; degree++) {
      assert.equal(chordFor(0, degree, tilt, false).name, expected[tilt][degree - 1]);
    }
  }
});

test("右手修飾: キー+1 / キー−1半音", () => {
  assert.equal(chordFor(1, 1, "straight", false).name, "C#"); // キーC+1
  assert.equal(chordFor(11, 1, "straight", false).name, "B"); // キーC−1
});

test("右手修飾: 7度に上書き（キーC）", () => {
  assert.equal(chordFor(0, 7, "straight", false).name, "Bdim");
  assert.equal(chordFor(0, 7, "in", false).name, "B");
  assert.equal(chordFor(0, 7, "out", false).name, "Bm");
});

test("右手修飾: セブンス追加", () => {
  assert.equal(chordFor(0, 1, "straight", true).name, "C7");
  assert.equal(chordFor(0, 1, "out", true).name, "Cm7");
  assert.equal(chordFor(0, 6, "straight", true).name, "Am7");
  assert.equal(chordFor(0, 7, "straight", true).name, "Bm7b5");
});

test("他キーでの例", () => {
  assert.equal(chordFor(5, 4, "straight", false).name, "A#");  // キーF 4度（Bb）
  assert.equal(chordFor(7, 5, "straight", false).name, "D");   // キーG 5度
  assert.equal(chordFor(9, 6, "straight", false).name, "F#m"); // キーA 6度
});

test("MIDIノート（ルート配置と構成音）", () => {
  assert.deepEqual(chordFor(0, 1, "straight", false).midiNotes, [60, 64, 67]); // C
  assert.deepEqual(chordFor(0, 5, "straight", false).midiNotes, [55, 59, 62]); // G
  assert.deepEqual(chordFor(0, 6, "straight", false).midiNotes, [57, 60, 64]); // Am
});

test("キー選択の対応と音名", () => {
  assert.deepEqual(KEY_PCS, [0, 2, 4, 5, 7, 9]); // 右手1〜5本・🤘 → C D E F G A
  assert.equal(pcName(-1), "B");
});

test("ジェスチャー値（🤘=6と通常2本の区別）", () => {
  const f = (thumb, index, middle, ring, pinky) => ({ thumb, index, middle, ring, pinky });
  assert.equal(gestureValue(f(false, true, false, false, true)), 6); // 🤘
  assert.equal(gestureValue(f(false, true, true, false, false)), 2); // 通常2本
  assert.equal(gestureValue(f(false, false, false, false, false)), 0); // グー
  assert.equal(gestureValue(f(true, true, true, true, true)), 5); // パー
});

test("合成ランドマークでの指判定・倒し判定", () => {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  lm[0] = { x: 0.5, y: 0.9 };                    // 手首
  lm[6] = { x: 0.45, y: 0.6 }; lm[8] = { x: 0.45, y: 0.4 };   // 人差し指: 伸展
  lm[10] = { x: 0.5, y: 0.6 }; lm[12] = { x: 0.5, y: 0.38 };  // 中指: 伸展
  lm[14] = { x: 0.55, y: 0.6 }; lm[16] = { x: 0.55, y: 0.58 }; // 薬指: 屈曲
  lm[18] = { x: 0.6, y: 0.62 }; lm[20] = { x: 0.6, y: 0.6 };   // 小指: 屈曲
  lm[17] = { x: 0.6, y: 0.75 }; lm[3] = { x: 0.38, y: 0.7 }; lm[4] = { x: 0.36, y: 0.68 }; // 親指: 屈曲
  assert.deepEqual(fingersFromLandmarks(lm),
    { thumb: false, index: true, middle: true, ring: false, pinky: false });

  const tilted = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  tilted[0] = { x: 0.5, y: 0.9 }; tilted[9] = { x: 0.3, y: 0.5 };
  assert.equal(tiltFromLandmarks(tilted, "left"), "in"); // 左手が内側へ倒れた状態
});
