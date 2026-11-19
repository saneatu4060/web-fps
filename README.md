ブラウザで遊べるFPS（Three.js + Next.js）を作って育てる場所。

## 遊び方

```bash
npm run dev
```

ブラウザで http://localhost:3000 を開いてクリック。

- マウス: 視点 / 左クリック: 撃つ（押しっぱなしで連射）
- W A S D: 移動 / Shift: 走る / Space: ジャンプ
- R: リロード / Esc: 一時停止
- 頭に当てると一撃
- 坂から高台・橋に登れる。15秒たつとドローン（目が光ったら急降下）が来る

## 中身

- `game/Game.ts` — ゲーム本体（移動・射撃・敵・当たり判定・音）。冒頭の「調整用の数値」で速さや弾数を変えられる
- `components/GameCanvas.tsx` — 画面表示（体力・スコア・弾数・開始/ゲームオーバー画面）
- `game/terrain.ts` — 高さのある地形（台・坂・橋）の当たり判定と重力
- `game/visuals.ts` — 見た目（空・光・質感）。ゲームの動きには関わらない
- `app/page.tsx` — ページの入口
- `public/textures/` — 質感の画像（[Poly Haven](https://polyhaven.com)、CC0）
- `docs/screenshots/` — 変更前後の画面

開発中（`npm run dev`）は、ブラウザの開発者ツールで `__game` と打つとゲームの中身を直接触れる（動作確認用）。

## 次に足す候補

- 敵の種類（速い敵、撃ち返す敵）
- 武器の種類・回復アイテム
- 3Dモデルや効果音の素材への差し替え
