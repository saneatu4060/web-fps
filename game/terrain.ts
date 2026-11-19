import * as THREE from "three";

// 高さのある地形（台・坂・橋）の当たり判定。
// 考え方：地形は「上から見た長方形」と「その場所の高さ」の組み合わせで表す。
// - 足元より少し上(STEP_HEIGHT)までの高さなら、乗れる（床になる）
// - それより高く、頭より下にあるなら、壁として横に押し返す
// - 頭より上にあるもの（橋の下など）は、くぐれる

/** 段差をそのまま登れる高さ */
export const STEP_HEIGHT = 0.45;

export interface Solid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** 下の面の高さ（橋なら宙に浮いた高さ、それ以外は 0） */
  bottom: number;
  /** 上の面の高さ。坂なら低い側の高さ */
  top: number;
  /** 坂のとき：どの向きに高くなるか。 axis の座標が from → to に進むと、高さが top → rampTop になる */
  ramp?: { axis: "x" | "z"; from: number; to: number; rampTop: number };
}

/** その場所での上の面の高さ */
export function surfaceHeight(s: Solid, x: number, z: number) {
  if (!s.ramp) return s.top;
  const v = s.ramp.axis === "x" ? x : z;
  const t = THREE.MathUtils.clamp((v - s.ramp.from) / (s.ramp.to - s.ramp.from), 0, 1);
  return THREE.MathUtils.lerp(s.top, s.ramp.rampTop, t);
}

function contains(s: Solid, x: number, z: number) {
  return x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ;
}

/**
 * 立っていられる床の高さ。足元の高さ feet から STEP_HEIGHT までの範囲で、一番高い面を返す。
 * （それより高い面は「壁」なので床にしない。下を落ちている途中で台をすり抜けないよう、
 *   feet には動く前の足元の高さを渡す）
 */
export function groundAt(solids: Solid[], x: number, z: number, feet: number) {
  let g = 0;
  for (const s of solids) {
    if (!contains(s, x, z)) continue;
    const h = surfaceHeight(s, x, z);
    if (h <= feet + STEP_HEIGHT && h > g) g = h;
  }
  return g;
}

/** 頭をぶつける天井（橋の裏など）の高さ。なければ Infinity */
export function ceilingAt(solids: Solid[], x: number, z: number, head: number) {
  let c = Infinity;
  for (const s of solids) {
    if (s.bottom <= 0 || !contains(s, x, z)) continue;
    if (s.bottom >= head - 0.05 && s.bottom < c) c = s.bottom;
  }
  return c;
}

/** 円（プレイヤーや敵の足元）が壁になる地形にめり込んでいたら、横へ押し出す */
export function pushOut(solids: Solid[], p: THREE.Vector3, r: number, height: number) {
  for (const s of solids) {
    const cx = THREE.MathUtils.clamp(p.x, s.minX, s.maxX);
    const cz = THREE.MathUtils.clamp(p.z, s.minZ, s.maxZ);
    const dx = p.x - cx;
    const dz = p.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    // 乗れる高さなら壁ではない／頭より上にあるならくぐれる
    if (surfaceHeight(s, cx, cz) <= p.y + STEP_HEIGHT) continue;
    if (s.bottom >= p.y + height) continue;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      p.x = cx + (dx / d) * r;
      p.z = cz + (dz / d) * r;
    } else {
      // 中心が中に入ってしまった場合は、一番近い面から出す
      const left = p.x - s.minX;
      const right = s.maxX - p.x;
      const near = p.z - s.minZ;
      const far = s.maxZ - p.z;
      const m = Math.min(left, right, near, far);
      if (m === left) p.x = s.minX - r;
      else if (m === right) p.x = s.maxX + r;
      else if (m === near) p.z = s.minZ - r;
      else p.z = s.maxZ + r;
    }
  }
}

/**
 * 重力つきで上下に動かす（プレイヤーと地上の敵の共通処理）。
 * 戻り値は「床に立っているか」。
 */
export function moveVertical(
  solids: Solid[],
  p: THREE.Vector3,
  body: { velY: number; onGround: boolean },
  height: number,
  gravity: number,
  dt: number,
) {
  const feetBefore = p.y;
  body.velY -= gravity * dt;
  p.y += body.velY * dt;

  // 頭上の天井
  if (body.velY > 0) {
    const ceil = ceilingAt(solids, p.x, p.z, feetBefore + height);
    if (p.y + height > ceil) {
      p.y = ceil - height;
      body.velY = 0;
    }
  }

  const ground = groundAt(solids, p.x, p.z, feetBefore);
  // 着地。坂を下っているときは少しの落差なら吸い付かせて、ガタガタ跳ねないようにする
  const snap = body.onGround && body.velY <= 0 && feetBefore - ground < 0.6;
  if (p.y <= ground || snap) {
    p.y = ground;
    body.velY = 0;
    body.onGround = true;
  } else {
    body.onGround = false;
  }
  return body.onGround;
}

/**
 * 坂の形（くさび形）を作る。worldScaledBox で作った箱の、低い側の上の角を下げる。
 * axis 方向に from 側が低く、to 側が高い。
 */
export function toWedge(geo: THREE.BufferGeometry, axis: "x" | "z", lowAtNegative: boolean) {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i));
  for (let i = 0; i < pos.count; i++) {
    const v = axis === "x" ? pos.getX(i) : pos.getZ(i);
    const isLowEnd = lowAtNegative ? v < 0 : v > 0;
    if (pos.getY(i) > minY && isLowEnd) pos.setY(i, minY + 0.02);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}
