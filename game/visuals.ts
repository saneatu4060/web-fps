import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";

// 見た目まわり（空・光・質感）をまとめたファイル。ゲームの動きやルールには関わらない。
// 質感の画像は Poly Haven（https://polyhaven.com、CC0＝自由に使える）のもの。

/** 太陽の向き（空の描き方と、影を落とす光の両方で使う） */
export const SUN_DIR = new THREE.Vector3()
  .setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 40), THREE.MathUtils.degToRad(65))
  .normalize();

/** 映画のような色の整え方と、柔らかい影の設定 */
export function setupRenderer(renderer: THREE.WebGLRenderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
}

/**
 * 空（太陽・雲つき）を作る。返り値の update を毎フレーム呼ぶと、空がカメラに付いてきて雲が流れる。
 * あわせて、空の色を周りの物への映り込み・環境光（scene.environment）としても使う。
 */
export function createSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const setup = (s: Sky) => {
    const u = s.material.uniforms;
    u.turbidity.value = 4;
    u.rayleigh.value = 1.2;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = 0.45;
    u.cloudDensity.value = 0.5;
    u.sunPosition.value.copy(SUN_DIR);
  };

  // 映り込み用：太陽の円盤は消して、空だけを一度ぼかし込む
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  setup(envSky);
  envSky.material.uniforms.showSunDisc.value = 0;
  envSky.scale.setScalar(50);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(envScene, 0.02).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.25;
  envSky.geometry.dispose();
  envSky.material.dispose();
  pmrem.dispose();

  // 実際に見える空：カメラの描画範囲(200)に収まる大きさにして、カメラに付いて回らせる
  const sky = new Sky();
  setup(sky);
  sky.scale.setScalar(180);
  sky.frustumCulled = false;
  scene.add(sky);

  return {
    update(camera: THREE.Camera, time: number) {
      sky.position.copy(camera.position);
      sky.material.uniforms.time.value = time;
    },
    dispose() {
      sky.geometry.dispose();
      sky.material.dispose();
      env.dispose();
    },
  };
}

/** 質感（色・凹凸・ざらつき）と、何メートルごとに模様を繰り返すか */
export interface Surface {
  material: THREE.MeshStandardMaterial;
  tile: number;
}

const loader = new THREE.TextureLoader();

/**
 * public/textures/<name>/ にある3枚の画像から質感を作る。
 * - diff.jpg   … 色
 * - nor_gl.jpg … 細かい凹凸（光の当たり方が変わる）
 * - arm.jpg    … R=すき間の暗さ(AO), G=ざらつき, B=金属かどうか を1枚に詰めたもの
 */
export function loadSurface(
  renderer: THREE.WebGLRenderer,
  name: string,
  tile: number,
  opts: { normalScale?: number; tint?: THREE.ColorRepresentation } = {},
): Surface {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const load = (file: string, srgb: boolean) => {
    const t = loader.load(`/textures/${name}/${file}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const arm = load("arm", false);
  const n = opts.normalScale ?? 1;
  const material = new THREE.MeshStandardMaterial({
    map: load("diff", true),
    normalMap: load("nor_gl", false),
    normalScale: new THREE.Vector2(n, n),
    aoMap: arm,
    roughnessMap: arm,
    metalnessMap: arm,
    roughness: 1,
    metalness: 1,
    color: opts.tint ?? 0xffffff,
  });
  return { material, tile };
}

/**
 * 箱を作る。普通の箱は面ごとに画像を1枚引き伸ばすので、大きい箱ほど模様がぼやける。
 * ここでは面の大きさ(メートル)に合わせて模様を繰り返させ、どの大きさの箱でも同じ細かさに見せる。
 */
export function worldScaledBox(w: number, h: number, d: number, tile: number) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  // BoxGeometry の面の順番: 右,左(奥行き×高さ) / 上,下(幅×奥行き) / 手前,奥(幅×高さ)。各面4頂点
  const faceSize: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let face = 0; face < 6; face++) {
    const [su, sv] = faceSize[face];
    for (let i = face * 4; i < face * 4 + 4; i++) {
      uv.setXY(i, (uv.getX(i) * su) / tile, (uv.getY(i) * sv) / tile);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** 平らな地面。worldScaledBox と同じく、広さに合わせて模様を繰り返す */
export function worldScaledPlane(size: number, tile: number) {
  const geo = new THREE.PlaneGeometry(size, size);
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * size) / tile, (uv.getY(i) * size) / tile);
  uv.needsUpdate = true;
  return geo;
}
