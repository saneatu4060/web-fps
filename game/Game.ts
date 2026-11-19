import * as THREE from "three";
import {
  SUN_DIR,
  createSky,
  loadSurface,
  setupRenderer,
  worldScaledBox,
  worldScaledPlane,
  type Surface,
} from "./visuals";
import { groundAt, moveVertical, pushOut, toWedge, type Solid } from "./terrain";

// ゲーム本体。React には依存せず、画面表示用の情報だけ onHud で外へ渡す。

export type GameStatus = "ready" | "playing" | "paused" | "over";

export interface HudState {
  status: GameStatus;
  hp: number;
  score: number;
  ammo: number;
  reloading: boolean;
  /** ダメージを受けるたびに増える番号（画面を赤く光らせる合図） */
  hurt: number;
  /** 弾が敵に当たるたびに増える番号（照準を光らせる合図） */
  hit: number;
}

// ---- 調整用の数値 ----
const ARENA = 30; // 中心から壁までの距離
const EYE_HEIGHT = 1.6;
const PLAYER_RADIUS = 0.4;
const WALK_SPEED = 6;
const RUN_SPEED = 9.5;
const JUMP_SPEED = 6.5;
const GRAVITY = 20;
const MOUSE_SENS = 0.0022;

const MAG_SIZE = 30;
const FIRE_INTERVAL = 0.11;
const RELOAD_TIME = 1.3;

const PLAYER_HEIGHT = 1.8;

const ENEMY_RADIUS = 0.5;
const ENEMY_HEIGHT = 2.2;
const ENEMY_HP = 3;
const ENEMY_DAMAGE = 10;
const ENEMY_ATTACK_INTERVAL = 0.8;
const MAX_ENEMIES = 40;

// ドローン（空を飛ぶ敵）
const DRONE_HP = 2;
const DRONE_DAMAGE = 15;
const DRONE_SPEED = 7; // 上空を回るときの速さ
const DRONE_DIVE_SPEED = 16; // 急降下の速さ
const DRONE_START_TIME = 15; // 開始から何秒でドローンが出始めるか
const MAX_DRONES = 6;

/** 地上の敵が高台へ登るための目印（坂の下と上） */
interface Zone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
  rampLow: THREE.Vector2;
  rampHigh: THREE.Vector2;
}

type DronePhase = "circle" | "aim" | "dive" | "recover";

interface Enemy {
  kind: "ground" | "drone";
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  hp: number;
  attackCd: number;
  flash: number;
  // 地上の敵
  sideSign: number;
  sideTimer: number;
  velY: number;
  onGround: boolean;
  // ドローン
  phase: DronePhase;
  phaseTimer: number;
  orbit: number;
  diveDir: THREE.Vector3;
  rotors: THREE.Object3D[];
  eyeMat?: THREE.MeshStandardMaterial;
}

interface Effect {
  obj: THREE.Object3D;
  ttl: number;
  dispose: () => void;
}

export class Game {
  private container: HTMLElement;
  private onHud: (s: HudState) => void;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private lastTime = performance.now();
  private raycaster = new THREE.Raycaster();
  private rafId = 0;
  private disposed = false;
  private sky!: ReturnType<typeof createSky>;

  private solids: Solid[] = [];
  private zones: Zone[] = [];
  private solidMeshes: THREE.Object3D[] = [];
  private enemies: Enemy[] = [];
  private effects: Effect[] = [];

  private gun: THREE.Group;
  private muzzleLight: THREE.PointLight;
  private gunKick = 0;

  private enemyBodyGeo = new THREE.CapsuleGeometry(ENEMY_RADIUS, 0.8, 4, 10);
  private enemyHeadGeo = new THREE.SphereGeometry(0.32, 12, 10);
  private enemyHeadMat = new THREE.MeshStandardMaterial({ color: 0xffd9a0, roughness: 0.55 });

  // ドローンの部品（全機で使い回す）
  private droneBodyGeo = new THREE.SphereGeometry(0.38, 16, 12);
  private droneArmGeo = new THREE.BoxGeometry(1.5, 0.06, 0.1);
  private droneRotorGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.02, 16);
  private droneEyeGeo = new THREE.SphereGeometry(0.11, 12, 8);
  private droneFrameMat = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.4, metalness: 0.6 });
  private droneRotorMat = new THREE.MeshStandardMaterial({
    color: 0x111111,
    transparent: true,
    opacity: 0.55,
  });

  // プレイヤーの状態
  private pos = new THREE.Vector3(0, 0, 0); // 足元の位置
  private body = { velY: 0, onGround: true }; // 上下の速さと、床に立っているか
  private yaw = 0;
  private pitch = 0;
  private keys = new Set<string>();
  private firing = false;
  private fireCd = 0;
  private reloadTimer = 0;

  private hud: HudState = {
    status: "ready",
    hp: 100,
    score: 0,
    ammo: MAG_SIZE,
    reloading: false,
    hurt: 0,
    hit: 0,
  };
  private elapsed = 0;
  private spawnTimer = 1;

  private audio: AudioContext | null = null;

  constructor(container: HTMLElement, onHud: (s: HudState) => void) {
    this.container = container;
    this.onHud = onHud;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    setupRenderer(this.renderer);
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 200);
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);

    this.buildWorld();

    // 手に持っている銃（カメラにくっつける）
    this.gun = new THREE.Group();
    // 少し金属っぽくして、空の映り込みが乗るようにする
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x2e3238, roughness: 0.45, metalness: 0.4 });
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.55), gunMat);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.09), gunMat);
    grip.position.set(0, -0.12, 0.17);
    this.gun.add(barrel, grip);
    this.muzzleLight = new THREE.PointLight(0xffc060, 0, 8);
    this.muzzleLight.position.set(0, 0.02, -0.35);
    this.gun.add(this.muzzleLight);
    this.gun.position.set(0.22, -0.2, -0.45);
    this.camera.add(this.gun);

    this.resize();
    this.resetPlayer();

    window.addEventListener("resize", this.resize);
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("keyup", this.onKeyUp);
    document.addEventListener("mousemove", this.onMouseMove);
    document.addEventListener("mousedown", this.onMouseDown);
    document.addEventListener("mouseup", this.onMouseUp);
    document.addEventListener("pointerlockchange", this.onLockChange);
    window.addEventListener("blur", this.onBlur);

    this.emit();
    this.loop();
  }

  // ---- 外から呼ぶ操作 ----

  /** 開始・再開・やり直し。クリックなどユーザー操作の中から呼ぶこと。 */
  start() {
    if (this.hud.status === "over" || this.hud.status === "ready") this.resetRun();
    if (!this.audio) {
      try {
        this.audio = new AudioContext();
      } catch {
        this.audio = null;
      }
    }
    const el = this.renderer.domElement;
    try {
      // Esc 直後は少しの間ブラウザに断られることがある。その場合はもう一度クリックすれば入る。
      const p = el.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      /* 何もしない */
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("keyup", this.onKeyUp);
    document.removeEventListener("mousemove", this.onMouseMove);
    document.removeEventListener("mousedown", this.onMouseDown);
    document.removeEventListener("mouseup", this.onMouseUp);
    document.removeEventListener("pointerlockchange", this.onLockChange);
    window.removeEventListener("blur", this.onBlur);
    if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    this.audio?.close().catch(() => {});
    this.sky.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- ステージ作り ----

  private buildWorld() {
    // 空（太陽・雲）と、空の光の映り込み
    this.sky = createSky(this.renderer, this.scene);
    // 遠くほど少し霞ませて奥行きを出す
    this.scene.fog = new THREE.Fog(0xc9d3dc, 40, 160);

    // 空の光は scene.environment が担うので、補助の光は弱め
    this.scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x4a4136, 0.35));
    const sun = new THREE.DirectionalLight(0xfff0dc, 5);
    sun.position.copy(SUN_DIR).multiplyScalar(60);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
    const sc = sun.shadow.camera;
    const r = ARENA * 1.25;
    sc.left = -r;
    sc.right = r;
    sc.top = r;
    sc.bottom = -r;
    sc.near = 1;
    sc.far = 140;
    this.scene.add(sun);

    // 質感（public/textures/ の画像）
    const ground = loadSurface(this.renderer, "concrete_floor_worn_001", 4);
    const concrete = loadSurface(this.renderer, "concrete_wall_008", 3);
    const wood = loadSurface(this.renderer, "wood_planks_dirt", 2);
    const metal = loadSurface(this.renderer, "rusty_metal_02", 2.5);

    const floor = new THREE.Mesh(worldScaledPlane(ARENA * 2, ground.tile), ground.material);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.solidMeshes.push(floor);

    // 外周の壁
    const wallMat = concrete;
    const t = 1;
    const h = 5;
    const L = ARENA * 2 + t * 2;
    this.addBox(0, -ARENA - t / 2, L, t, h, wallMat, false);
    this.addBox(0, ARENA + t / 2, L, t, h, wallMat, false);
    this.addBox(-ARENA - t / 2, 0, t, L, h, wallMat, false);
    this.addBox(ARENA + t / 2, 0, t, L, h, wallMat, false);

    // ---- 高台・坂・橋 ----
    // 地図（上から見て、プレイヤーは中央で北＝画面奥を向いて始まる）
    //   北の高台A ──橋── 北東の塔E
    //   西の塔W ──橋── 南の高台B
    // それぞれ坂で地面とつながる。橋の下はくぐれる。
    const H = 3; // 高台の高さ
    // 北の高台A と、そこへ登る坂（南から北へ登る）
    this.addBox(0, -15, 10, 6, H, concrete, true);
    this.addRamp(-1.5, 1.5, -12, -5, "z", -5, -12, H, metal);
    this.addZone(-5, 5, -18, -12, H, [0, -3.5], [0, -13]);
    // 南の高台B（北から南へ登る）
    this.addBox(0, 15, 10, 6, H, concrete, true);
    this.addRamp(-1.5, 1.5, 5, 12, "z", 5, 12, H, metal);
    this.addZone(-5, 5, 12, 18, H, [0, 3.5], [0, 13]);
    // 北東の塔E（南から北へ登る坂）と、高台Aへの橋
    this.addBox(19, -15, 6, 6, H, concrete, true);
    this.addRamp(17.5, 20.5, -12, -5, "z", -5, -12, H, metal);
    this.addZone(16, 22, -18, -12, H, [19, -3.5], [19, -13]);
    this.addBox(10.5, -15, 11, 2, 0.4, metal, true, H - 0.4);
    // 南西の塔W（北から南へ登る坂）と、高台Bへの橋
    this.addBox(-19, 15, 6, 6, H, concrete, true);
    this.addRamp(-20.5, -17.5, 5, 12, "z", 5, 12, H, metal);
    this.addZone(-22, -16, 12, 18, H, [-19, 3.5], [-19, 13]);
    this.addBox(-10.5, 15, 11, 2, 0.4, metal, true, H - 0.4);
    // 高台の上の遮蔽物
    this.addBox(3.5, -16.8, 1.4, 1.4, 1.2, wood, true, H);
    this.addBox(-3.5, 16.8, 1.4, 1.4, 1.2, wood, true, H);
    this.addBox(20.5, -16.5, 1.4, 1.4, 1.2, wood, true, H);
    this.addBox(-20.5, 16.5, 1.4, 1.4, 1.2, wood, true, H);

    // ---- 地上の遮蔽物（x, z, 幅, 奥行き, 高さ）----
    const layout: [number, number, number, number, number, Surface][] = [
      [8, -6, 3, 3, 3, wood],
      [-9, -6, 2.5, 5, 3.2, metal],
      [-8, 7, 6, 2.5, 3.2, metal],
      [9, 8, 3, 3, 3, wood],
      [23, 2, 2, 7, 3.2, metal],
      [-23, -2, 2, 7, 3.2, metal],
      [-18, -17, 3, 3, 3, wood],
      [18, 17, 3, 3, 3, wood],
      [12, 22, 5, 2, 2.4, metal],
      [-12, -22, 5, 2, 2.4, metal],
      // 低い箱：飛び乗れる（ジャンプで登れる段差）
      [-3, 25, 2, 2, 1, wood],
      [3, -25, 2, 2, 1, wood],
    ];
    for (const [x, z, w, d, hh, m] of layout) this.addBox(x, z, w, d, hh, m, true);
  }

  /** 箱を置く。y は箱の下の面の高さ（橋や台の上に置くとき用） */
  private addBox(
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    surface: Surface,
    collide: boolean,
    y = 0,
  ) {
    const mesh = new THREE.Mesh(worldScaledBox(w, h, d, surface.tile), surface.material);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.solidMeshes.push(mesh);
    // 外周の壁は「範囲外に出さない」処理で止めるので、当たり判定リストには入れない
    if (collide) {
      this.solids.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        bottom: y,
        top: y + h,
      });
    }
  }

  /** 坂を置く。axis の座標が low の所で高さ0、high の所で高さ h */
  private addRamp(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    axis: "x" | "z",
    low: number,
    high: number,
    h: number,
    surface: Surface,
  ) {
    const w = maxX - minX;
    const d = maxZ - minZ;
    const geo = toWedge(worldScaledBox(w, h, d, surface.tile), axis, low < high);
    const mesh = new THREE.Mesh(geo, surface.material);
    mesh.position.set((minX + maxX) / 2, h / 2, (minZ + maxZ) / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.solidMeshes.push(mesh);
    this.solids.push({
      minX,
      maxX,
      minZ,
      maxZ,
      bottom: 0,
      top: 0,
      ramp: { axis, from: low, to: high, rampTop: h },
    });
  }

  /** 高台の範囲と、そこへ登る坂の「下の入口」「上の出口」 */
  private addZone(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    top: number,
    low: [number, number],
    high: [number, number],
  ) {
    this.zones.push({
      minX,
      maxX,
      minZ,
      maxZ,
      top,
      rampLow: new THREE.Vector2(...low),
      rampHigh: new THREE.Vector2(...high),
    });
  }

  // ---- 状態の初期化 ----

  private resetPlayer() {
    this.pos.set(0, 0, 0);
    this.body.velY = 0;
    this.body.onGround = true;
    this.yaw = 0;
    this.pitch = 0;
    this.syncCamera();
  }

  private resetRun() {
    for (const e of this.enemies) this.removeEnemy(e);
    this.enemies = [];
    this.resetPlayer();
    this.elapsed = 0;
    this.spawnTimer = 1;
    this.fireCd = 0;
    this.reloadTimer = 0;
    this.firing = false;
    // status も "ready" に戻す。"over" のままだと、マウス固定時に playing へ移れず止まる
    this.hud = { ...this.hud, status: "ready", hp: 100, score: 0, ammo: MAG_SIZE, reloading: false };
  }

  private emit(patch: Partial<HudState> = {}) {
    this.hud = { ...this.hud, ...patch };
    this.onHud(this.hud);
  }

  // ---- 入力 ----

  private get locked() {
    return document.pointerLockElement === this.renderer.domElement;
  }

  private onLockChange = () => {
    if (this.locked) {
      if (this.hud.status !== "over") this.emit({ status: "playing" });
    } else {
      this.keys.clear();
      this.firing = false;
      if (this.hud.status === "playing") this.emit({ status: "paused" });
    }
  };

  private onBlur = () => {
    this.keys.clear();
    this.firing = false;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.hud.status !== "playing") return;
    this.keys.add(e.code);
    if (e.code === "KeyR") this.startReload();
    if (e.code === "Space") e.preventDefault();
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.locked || this.hud.status !== "playing") return;
    this.yaw -= e.movementX * MOUSE_SENS;
    this.pitch -= e.movementY * MOUSE_SENS;
    const lim = Math.PI / 2 - 0.02;
    this.pitch = Math.max(-lim, Math.min(lim, this.pitch));
  };

  private onMouseDown = (e: MouseEvent) => {
    if (e.button === 0 && this.locked && this.hud.status === "playing") this.firing = true;
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.firing = false;
  };

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  // ---- 毎フレームの処理 ----

  private loop = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    if (this.hud.status === "playing") this.update(dt);
    this.updateEffects(dt);
    this.sky.update(this.camera, now / 1000);
    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number) {
    this.elapsed += dt;
    this.updatePlayer(dt);
    this.updateWeapon(dt);
    this.updateSpawning(dt);
    this.updateEnemies(dt);
  }

  private updatePlayer(dt: number) {
    const k = this.keys;
    let f = 0;
    let s = 0;
    if (k.has("KeyW") || k.has("ArrowUp")) f += 1;
    if (k.has("KeyS") || k.has("ArrowDown")) f -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) s += 1;
    if (k.has("KeyA") || k.has("ArrowLeft")) s -= 1;

    if (f !== 0 || s !== 0) {
      const len = Math.hypot(f, s);
      f /= len;
      s /= len;
      const speed = k.has("ShiftLeft") || k.has("ShiftRight") ? RUN_SPEED : WALK_SPEED;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      // 前方向は (-sin, -cos)、右方向は (cos, -sin)
      this.pos.x += (-sin * f + cos * s) * speed * dt;
      this.pos.z += (-cos * f - sin * s) * speed * dt;
    }

    this.resolveCollision(this.pos, PLAYER_RADIUS, PLAYER_HEIGHT);

    if (k.has("Space") && this.body.onGround) {
      this.body.velY = JUMP_SPEED;
      this.body.onGround = false;
    }
    moveVertical(this.solids, this.pos, this.body, PLAYER_HEIGHT, GRAVITY, dt);
    this.syncCamera();
  }

  private syncCamera() {
    this.camera.position.set(this.pos.x, this.pos.y + EYE_HEIGHT, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  /** 円（プレイヤーや敵）が壁になる地形にめり込んでいたら外へ押し出し、外周の壁の内側に収める */
  private resolveCollision(p: THREE.Vector3, r: number, height: number) {
    pushOut(this.solids, p, r, height);
    const lim = ARENA - r;
    p.x = Math.max(-lim, Math.min(lim, p.x));
    p.z = Math.max(-lim, Math.min(lim, p.z));
  }

  // ---- 武器 ----

  private startReload() {
    if (this.reloadTimer > 0 || this.hud.ammo >= MAG_SIZE) return;
    this.reloadTimer = RELOAD_TIME;
    this.emit({ reloading: true });
    this.beep(320, 0.08, "triangle", 0.05);
  }

  private updateWeapon(dt: number) {
    this.fireCd -= dt;
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.emit({ ammo: MAG_SIZE, reloading: false });
        this.beep(520, 0.08, "triangle", 0.05);
      }
    } else if (this.firing && this.fireCd <= 0) {
      if (this.hud.ammo > 0) this.shoot();
      else this.startReload();
    }

    // 撃った反動と、リロード中に銃を下げる動き
    this.gunKick = Math.max(0, this.gunKick - dt * 8);
    const lower = this.reloadTimer > 0 ? 0.18 : 0;
    this.gun.position.set(0.22, -0.2 - lower, -0.45 + this.gunKick * 0.06);
    this.gun.rotation.x = this.gunKick * 0.12 - lower * 2.5;
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 600);
  }

  private shoot() {
    this.fireCd = FIRE_INTERVAL;
    this.gunKick = 1;
    this.muzzleLight.intensity = 40;
    this.beep(180, 0.07, "square", 0.06, 60);

    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    this.raycaster.far = 150;
    const targets: THREE.Object3D[] = [...this.solidMeshes];
    for (const e of this.enemies) targets.push(e.group);
    const hits = this.raycaster.intersectObjects(targets, true);
    const hit = hits[0];

    const from = new THREE.Vector3();
    this.muzzleLight.getWorldPosition(from);
    const to = hit
      ? hit.point.clone()
      : this.raycaster.ray.origin.clone().addScaledVector(this.raycaster.ray.direction, 100);
    this.addTracer(from, to);

    let hitCount = this.hud.hit;
    let score = this.hud.score;
    if (hit) {
      const enemy = hit.object.userData.enemy as Enemy | undefined;
      if (enemy) {
        const head = hit.object.userData.head === true;
        enemy.hp -= head ? 3 : 1;
        enemy.flash = 0.1;
        hitCount++;
        if (enemy.hp <= 0) {
          // 頭を撃ち抜くか、ドローンを落とすと高得点
          score += head || enemy.kind === "drone" ? 150 : 100;
          this.killEnemy(enemy);
          this.beep(700, 0.12, "sine", 0.07, 300);
        } else {
          this.beep(900, 0.04, "sine", 0.04);
        }
      } else {
        this.addSpark(hit.point);
      }
    }
    this.emit({ ammo: this.hud.ammo - 1, hit: hitCount, score });
  }

  private addTracer(from: THREE.Vector3, to: THREE.Vector3) {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.8 });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.effects.push({
      obj: line,
      ttl: 0.05,
      dispose: () => {
        geo.dispose();
        mat.dispose();
      },
    });
  }

  private addSpark(at: THREE.Vector3) {
    const geo = new THREE.SphereGeometry(0.06, 6, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xfff2c0 });
    const m = new THREE.Mesh(geo, mat);
    m.position.copy(at);
    this.scene.add(m);
    this.effects.push({
      obj: m,
      ttl: 0.12,
      dispose: () => {
        geo.dispose();
        mat.dispose();
      },
    });
  }

  private updateEffects(dt: number) {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.ttl -= dt;
      if (fx.ttl <= 0) {
        this.scene.remove(fx.obj);
        fx.dispose();
        this.effects.splice(i, 1);
      }
    }
  }

  // ---- 敵 ----

  private updateSpawning(dt: number) {
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    // 時間がたつほど湧く間隔が短くなる
    this.spawnTimer = Math.max(0.45, 2.2 - this.elapsed * 0.02);
    if (this.enemies.length >= MAX_ENEMIES) return;
    const drones = this.enemies.filter((e) => e.kind === "drone").length;
    // 開始からしばらくたつと、3回に1回くらいドローンが来る
    if (this.elapsed > DRONE_START_TIME && drones < MAX_DRONES && Math.random() < 0.33) {
      this.spawnDrone();
    } else {
      this.spawnGround();
    }
  }

  /** 外周のどこか、プレイヤーから離れた場所 */
  private pickSpawnPoint() {
    const p = new THREE.Vector3();
    for (let i = 0; i < 10; i++) {
      const edge = ARENA - 1.5;
      const along = (Math.random() * 2 - 1) * edge;
      const side = Math.floor(Math.random() * 4);
      if (side === 0) p.set(along, 0, -edge);
      else if (side === 1) p.set(along, 0, edge);
      else if (side === 2) p.set(-edge, 0, along);
      else p.set(edge, 0, along);
      if (Math.hypot(p.x - this.pos.x, p.z - this.pos.z) > 14) break;
    }
    return p;
  }

  private newEnemy(kind: Enemy["kind"], group: THREE.Group, bodyMat: THREE.MeshStandardMaterial, hp: number): Enemy {
    return {
      kind,
      group,
      bodyMat,
      hp,
      attackCd: 0.4,
      flash: 0,
      sideSign: Math.random() < 0.5 ? -1 : 1,
      sideTimer: 0,
      velY: 0,
      onGround: true,
      phase: "circle",
      phaseTimer: 2 + Math.random() * 2,
      orbit: Math.random() * Math.PI * 2,
      diveDir: new THREE.Vector3(),
      rotors: [],
    };
  }

  private spawnGround() {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xd0342c, roughness: 0.6 });
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.enemyBodyGeo, bodyMat);
    body.position.y = 0.9;
    body.castShadow = true;
    const head = new THREE.Mesh(this.enemyHeadGeo, this.enemyHeadMat);
    head.position.y = 1.95;
    head.castShadow = true;
    group.add(body, head);
    group.position.copy(this.pickSpawnPoint());
    this.resolveCollision(group.position, ENEMY_RADIUS, ENEMY_HEIGHT);
    this.scene.add(group);

    const enemy = this.newEnemy("ground", group, bodyMat, ENEMY_HP);
    body.userData.enemy = enemy;
    head.userData.enemy = enemy;
    head.userData.head = true;
    this.enemies.push(enemy);
  }

  private spawnDrone() {
    // 胴体（撃たれると白く光る）・4本の腕・回るプロペラ・赤く光る目
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3b4250, roughness: 0.35, metalness: 0.6 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a1a, emissiveIntensity: 3 });
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.droneBodyGeo, bodyMat);
    body.scale.set(1, 0.55, 1);
    body.castShadow = true;
    const eye = new THREE.Mesh(this.droneEyeGeo, eyeMat);
    eye.position.set(0, -0.05, 0.33);
    group.add(body, eye);
    const enemy = this.newEnemy("drone", group, bodyMat, DRONE_HP);
    enemy.eyeMat = eyeMat;
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      const arm = new THREE.Mesh(this.droneArmGeo, this.droneFrameMat);
      arm.rotation.y = angle;
      arm.castShadow = true;
      group.add(arm);
      arm.userData.enemy = enemy;
    }
    for (const [x, z] of [[0.53, 0.53], [-0.53, 0.53], [0.53, -0.53], [-0.53, -0.53]]) {
      const rotor = new THREE.Mesh(this.droneRotorGeo, this.droneRotorMat);
      rotor.position.set(x, 0.08, z);
      group.add(rotor);
      rotor.userData.enemy = enemy;
      enemy.rotors.push(rotor);
    }
    const p = this.pickSpawnPoint();
    p.y = 12 + Math.random() * 4;
    group.position.copy(p);
    this.scene.add(group);
    body.userData.enemy = enemy;
    eye.userData.enemy = enemy;
    this.enemies.push(enemy);
    // 出現の合図（高い音）
    this.beep(1400, 0.12, "sine", 0.03, 1800);
  }

  private removeEnemy(e: Enemy) {
    this.scene.remove(e.group);
    e.bodyMat.dispose();
    e.eyeMat?.dispose();
  }

  private killEnemy(e: Enemy) {
    this.removeEnemy(e);
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
  }

  /** プレイヤーが乗っている高台（地面にいるときは null） */
  private zoneOf(x: number, z: number, y: number) {
    for (const zn of this.zones) {
      if (y > zn.top - 0.6 && x > zn.minX - 0.6 && x < zn.maxX + 0.6 && z > zn.minZ - 0.6 && z < zn.maxZ + 0.6) {
        return zn;
      }
    }
    return null;
  }

  private updateEnemies(dt: number) {
    const dmg = { hp: this.hud.hp, hurt: this.hud.hurt };
    const playerZone = this.zoneOf(this.pos.x, this.pos.z, this.pos.y);

    for (const e of this.enemies) {
      if (e.kind === "ground") this.updateGroundEnemy(e, dt, playerZone, dmg);
      else this.updateDrone(e, dt, dmg);

      if (e.flash > 0) {
        e.flash -= dt;
        e.bodyMat.emissive.setHex(e.flash > 0 ? 0xffffff : 0x000000);
      }
    }

    // 地上の敵どうしが重ならないように押し分ける（高さが違えば押さない）
    const ground = this.enemies.filter((e) => e.kind === "ground");
    const min = ENEMY_RADIUS * 2;
    for (let i = 0; i < ground.length; i++) {
      for (let j = i + 1; j < ground.length; j++) {
        const a = ground[i].group.position;
        const b = ground[j].group.position;
        if (Math.abs(a.y - b.y) > 1) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < min && d > 1e-6) {
          const push = (min - d) / 2;
          a.x -= (dx / d) * push;
          a.z -= (dz / d) * push;
          b.x += (dx / d) * push;
          b.z += (dz / d) * push;
        }
      }
    }

    if (dmg.hurt !== this.hud.hurt) {
      this.beep(110, 0.15, "sawtooth", 0.08, 60);
      if (dmg.hp <= 0) {
        this.emit({ hp: 0, hurt: dmg.hurt, status: "over" });
        this.firing = false;
        this.keys.clear();
        if (this.locked) document.exitPointerLock();
      } else {
        this.emit({ hp: dmg.hp, hurt: dmg.hurt });
      }
    }
  }

  private updateGroundEnemy(
    e: Enemy,
    dt: number,
    playerZone: Zone | null,
    dmg: { hp: number; hurt: number },
  ) {
    const speed = 2.6 + Math.min(2.6, this.elapsed * 0.015);
    const p = e.group.position;

    // 行き先：プレイヤーが高台の上で、自分がまだ下にいるなら、まず坂の入口→坂の上を目指す
    let tx = this.pos.x;
    let tz = this.pos.z;
    if (playerZone && p.y < playerZone.top - 0.5) {
      const { rampLow, rampHigh } = playerZone;
      // 「入口→坂の上」の通り道の上にいるか（通り道の向きに測った進み具合 t と、道からの横ずれ side）
      const ax = rampHigh.x - rampLow.x;
      const az = rampHigh.y - rampLow.y;
      const len2 = ax * ax + az * az;
      const t = ((p.x - rampLow.x) * ax + (p.z - rampLow.y) * az) / len2;
      const side = Math.abs((p.x - rampLow.x) * az - (p.z - rampLow.y) * ax) / Math.sqrt(len2);
      const onPath = t > -0.08 && t < 1.1 && side < 1.3;
      const wp = onPath ? rampHigh : rampLow;
      tx = wp.x;
      tz = wp.y;
    }

    let dx = tx - p.x;
    let dz = tz - p.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    dx /= dist;
    dz /= dist;

    const toPlayer = Math.hypot(this.pos.x - p.x, this.pos.z - p.z);
    const reach = PLAYER_RADIUS + ENEMY_RADIUS + 0.25;
    if (toPlayer > reach - 0.1 || Math.abs(this.pos.y - p.y) > 1) {
      let mx = dx;
      let mz = dz;
      // 何かに引っかかっているあいだは横にずれて回り込む
      if (e.sideTimer > 0) {
        e.sideTimer -= dt;
        mx = -dz * e.sideSign + dx * 0.3;
        mz = dx * e.sideSign + dz * 0.3;
        const l = Math.hypot(mx, mz);
        mx /= l;
        mz /= l;
      }
      const ox = p.x;
      const oz = p.z;
      const step = speed * dt;
      p.x += mx * step;
      p.z += mz * step;
      this.resolveCollision(p, ENEMY_RADIUS, ENEMY_HEIGHT);
      const moved = Math.hypot(p.x - ox, p.z - oz);
      if (e.sideTimer <= 0 && moved < step * 0.35) e.sideTimer = 0.7;
    }
    moveVertical(this.solids, p, e, ENEMY_HEIGHT, GRAVITY, dt);

    e.group.rotation.y = Math.atan2(this.pos.x - p.x, this.pos.z - p.z);

    // 攻撃（すぐ近くにいて、高さもほぼ同じとき）
    e.attackCd -= dt;
    if (toPlayer < reach + 0.15 && Math.abs(this.pos.y - p.y) < 1.4 && e.attackCd <= 0) {
      e.attackCd = ENEMY_ATTACK_INTERVAL;
      dmg.hp -= ENEMY_DAMAGE;
      dmg.hurt++;
    }
  }

  /**
   * ドローンの動き：
   * circle  … プレイヤーの上空を回りながら様子を見る
   * aim     … 一瞬止まって目が強く光る（急降下の予告）
   * dive    … プレイヤーに向かって一直線に突っ込む
   * recover … 当たっても外れても、上空へ戻る
   */
  private updateDrone(e: Enemy, dt: number, dmg: { hp: number; hurt: number }) {
    const p = e.group.position;
    const chest = new THREE.Vector3(this.pos.x, this.pos.y + 1.2, this.pos.z);
    for (const r of e.rotors) r.rotation.y += dt * 40;
    e.phaseTimer -= dt;

    if (e.phase === "circle" || e.phase === "recover") {
      e.orbit += dt * 0.6;
      const radius = 9;
      const target = new THREE.Vector3(
        this.pos.x + Math.cos(e.orbit) * radius,
        Math.max(this.pos.y, 0) + 7 + Math.sin(e.orbit * 2) * 1.2,
        this.pos.z + Math.sin(e.orbit) * radius,
      );
      const toT = target.sub(p);
      const len = toT.length();
      const speed = e.phase === "recover" ? DRONE_SPEED * 1.3 : DRONE_SPEED;
      if (len > 0.01) p.addScaledVector(toT, Math.min(1, (speed * dt) / len));
      e.group.lookAt(chest);
      if (e.phaseTimer <= 0) {
        if (e.phase === "recover") {
          e.phase = "circle";
          e.phaseTimer = 2.5 + Math.random() * 2;
        } else {
          e.phase = "aim";
          e.phaseTimer = 0.6;
          this.beep(1200, 0.25, "square", 0.02, 2200);
        }
      }
    } else if (e.phase === "aim") {
      e.group.lookAt(chest);
      if (e.eyeMat) e.eyeMat.emissiveIntensity = 3 + Math.sin(performance.now() / 30) * 3 + 4;
      if (e.phaseTimer <= 0) {
        e.phase = "dive";
        e.phaseTimer = 2;
        e.diveDir.copy(chest).sub(p).normalize();
        if (e.eyeMat) e.eyeMat.emissiveIntensity = 3;
      }
    } else if (e.phase === "dive") {
      p.addScaledVector(e.diveDir, DRONE_DIVE_SPEED * dt);
      // 地面や台にぶつかったら止まって戻る
      const floor = groundAt(this.solids, p.x, p.z, p.y) + 0.4;
      const hitPlayer = p.distanceTo(chest) < 1.1;
      if (hitPlayer) {
        dmg.hp -= DRONE_DAMAGE;
        dmg.hurt++;
      }
      if (hitPlayer || p.y < floor || e.phaseTimer <= 0) {
        p.y = Math.max(p.y, floor);
        e.phase = "recover";
        e.phaseTimer = 1.5;
      }
    }
    const lim = ARENA - 1;
    p.x = THREE.MathUtils.clamp(p.x, -lim, lim);
    p.z = THREE.MathUtils.clamp(p.z, -lim, lim);
  }

  // ---- 音（素材ファイルを使わず、その場で簡単な音を鳴らす） ----

  private beep(freq: number, dur: number, type: OscillatorType, vol: number, endFreq?: number) {
    const ctx = this.audio;
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur);
  }
}
