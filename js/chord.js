// コード計算の純粋ロジック（DOM・ブラウザAPIに依存しない。Nodeからimportしてテスト可能）
export const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
export const SCALE_INTERVALS = [0,2,4,5,7,9,11];            // メジャースケール 度数1〜7
export const DIATONIC_QUALITY = ["major","minor","minor","major","major","minor","dim"];
export const KEY_PCS = [0,2,4,5,7,9];                       // 右手1〜5本・🤘 → キー C D E F G A

export function pcName(pc){ return NOTE_NAMES[((pc % 12) + 12) % 12]; }

// tilt: "straight" | "in"（内側=メジャー） | "out"（外側=マイナー）
export function chordFor(keyPc, degree, tilt, seventh){
  const rootPc = ((keyPc + SCALE_INTERVALS[degree - 1]) % 12 + 12) % 12;
  let quality = DIATONIC_QUALITY[degree - 1];
  if (tilt === "in") quality = "major";
  if (tilt === "out") quality = "minor";
  const triad = quality === "major" ? [0,4,7]
              : quality === "minor" ? [0,3,7] : [0,3,6];
  const intervals = seventh ? triad.concat([10]) : triad.slice();
  let suffix = quality === "major" ? "" : quality === "minor" ? "m" : "dim";
  if (seventh) suffix = quality === "major" ? "7" : quality === "minor" ? "m7" : "m7b5";
  // ルートをMIDI 55〜66の範囲に置く（G=55, C=60, B=66）
  const rootMidi = 55 + (((rootPc - 7) % 12) + 12) % 12;
  return {
    name: pcName(rootPc) + suffix,
    rootPc, quality, seventh: !!seventh,
    midiNotes: intervals.map(i => rootMidi + i),
  };
}
