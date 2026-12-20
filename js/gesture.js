// 指・倒しの判定（ランドマーク→ジェスチャー値）。DOMに依存しない純粋ロジック
export const TILT_THRESHOLD_RAD = 0.35; // 約20度。実機調整用

// 指の開閉 {thumb,index,middle,ring,pinky} → 値 0〜6（🤘=6、それ以外は本数）
export function gestureValue(f){
  if (f.index && f.pinky && !f.middle && !f.ring) return 6; // 🤘
  return (f.thumb?1:0) + (f.index?1:0) + (f.middle?1:0) + (f.ring?1:0) + (f.pinky?1:0);
}

export function dist2d(a, b){ const dx = a.x - b.x, dy = a.y - b.y; return Math.hypot(dx, dy); }

// ランドマーク21点 → 指の開閉。手首からの距離比で判定し、倒しても崩れにくくする
export function fingersFromLandmarks(lm){
  const wrist = lm[0];
  const ext = (tip, pip) => dist2d(lm[tip], wrist) > dist2d(lm[pip], wrist) * 1.08;
  return {
    // 親指は小指付け根(17)からの距離で見る
    thumb:  dist2d(lm[4], lm[17]) > dist2d(lm[3], lm[17]) * 1.15,
    index:  ext(8, 6),
    middle: ext(12, 10),
    ring:   ext(16, 14),
    pinky:  ext(20, 18),
  };
}

// 左手の倒し判定。lmはカメラ生座標（鏡像でない）。
// 左手の内側（体の中心＝本人の右方向）は生画像では左方向なので dx<0 が "in"。
export function tiltFromLandmarks(lm, side){
  const dx = lm[9].x - lm[0].x;          // 手首→中指付け根
  const dy = lm[0].y - lm[9].y;          // 上向き正
  const angle = Math.atan2(dx, dy);      // 生画像で右へ倒れるほど正
  const inward = side === "left" ? -angle : angle;
  if (inward >  TILT_THRESHOLD_RAD) return "in";
  if (inward < -TILT_THRESHOLD_RAD) return "out";
  return "straight";
}
