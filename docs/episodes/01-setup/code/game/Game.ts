import * as THREE from "three";

// ゲーム本体。React には依存しない、ふつうの TypeScript のクラス。
// 第1回：Three.js の「3点セット（シーン・カメラ・レンダラー）」で、回る箱を表示する。

export class Game {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer; // 絵を描く係（ブラウザの <canvas> に描く）
  private scene = new THREE.Scene(); // 物を置く舞台
  private camera: THREE.PerspectiveCamera; // 舞台を見るカメラ
  private box: THREE.Mesh;
  private rafId = 0;
  private lastTime = performance.now();

  constructor(container: HTMLElement) {
    this.container = container;

    // 1. レンダラー：<canvas> を作って、画面に貼り付ける
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    // 2. カメラ：視野の広さ75度、0.05m〜200m の範囲を写す。人の目の高さ(1.6m)に置く
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 200);
    this.camera.position.set(0, 1.6, 5);
    this.camera.lookAt(0, 1, 0);

    // 3. 舞台づくり：空の色・光・床・箱
    this.scene.background = new THREE.Color(0x9fc4e8);

    // 空からのぼんやりした光（上が白、下が灰色）
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 1.1));
    // 太陽の光（影を落とす）
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(5, 10, 4);
    sun.castShadow = true;
    this.scene.add(sun);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshStandardMaterial({ color: 0x6f7c6a }),
    );
    floor.rotation.x = -Math.PI / 2; // 縦向きの板を寝かせて床にする
    floor.receiveShadow = true;
    this.scene.add(floor);

    // 形(Geometry)と見た目(Material)を組み合わせたものが Mesh
    this.box = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xb08a55 }),
    );
    this.box.position.set(0, 1, 0);
    this.box.castShadow = true;
    this.scene.add(this.box);

    this.resize();
    window.addEventListener("resize", this.resize);
    this.loop();
  }

  /** 後片付け。React が画面を外すときに呼ぶ */
  dispose() {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.resize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** 画面の大きさが変わったら、canvas とカメラの縦横比を合わせる */
  private resize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /** 毎フレーム（1秒に約60回）呼ばれる */
  private loop = () => {
    this.rafId = requestAnimationFrame(this.loop);
    // 前のフレームからの経過秒数。これを掛けると、パソコンの速さに関係なく同じ速さで動く
    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    this.box.rotation.y += dt * 1.0; // 1秒に約57度回る
    this.box.rotation.x += dt * 0.5;

    this.renderer.render(this.scene, this.camera);
  };
}
