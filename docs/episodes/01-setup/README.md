# 第1回 環境構築と、3Dの箱を画面に出す

## この回のゴール
**ブラウザに、床の上でくるくる回る箱が表示される。**

![完成画面](done.png)

この回で作る3つのファイルは、最終回まで同じ形のまま育てていく「骨組み」になる。

| ファイル | 役割 |
|---|---|
| `game/Game.ts` | ゲーム本体。Three.js で3Dを描く（React とは無関係のふつうのクラス） |
| `components/GameCanvas.tsx` | ゲームを React の画面に埋め込む部品 |
| `app/page.tsx` | ページの入口。`GameCanvas` を置くだけ |

正解のコードは `code/` にある（手順書どおりに作って、動くことを確認済み）。

---

## 録画の前に
- 作業フォルダは `~/dev` の外に作る（例：`~/fps-remake`）。ファイルツリーや検索に私的なメモが映らないようにするため
- 通知（メール・チャット）を切る
- ブラウザは録画用のプロフィールかシークレットウィンドウで開く（ブックマークや履歴を映さない）

## 用意するもの
- Node.js 20 以上（`node -v` で確認）
- Neovim（候補表示の設定済み）

---

## 手順

### 1. プロジェクトを作る
```bash
cd ~
npx create-next-app@latest fps-remake --ts --app --no-tailwind --eslint --no-src-dir --import-alias "@/*" --use-npm --turbopack --yes
cd fps-remake
```
- オプションなしで `npx create-next-app@latest fps-remake` と打つと、質問に答える形でも作れる。その場合は「TypeScript：使う／ESLint：使う／Tailwind：使わない／src フォルダ：使わない／App Router：使う」で答える
- `AGENTS.md` というファイルもできるが、AI 向けの説明書きなので気にしなくてよい

### 2. Three.js を入れる
```bash
npm i three
npm i -D @types/three
```
`@types/three` は、エディタに Three.js の候補や説明を出させるための「型の情報」。

### 3. 起動して、Next.js の最初の画面が出ることを確認
```bash
nvim .
```
Neovim で `Space + d` → ブラウザで Next.js のロゴの画面が出れば OK。
（Neovim を使わないなら、ターミナルで `npm run dev` → http://localhost:3000 ）

### 4. いらないものを消す
```bash
rm app/page.module.css
```
`app/globals.css` を、画面いっぱいに描くための最小限に書き換える：
```css
html,
body {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: #000;
}
```
`app/layout.tsx` からフォントの読み込みを外して、すっきりさせる：
```tsx
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FPS",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
```

### 5. ゲーム本体 `game/Game.ts` を作る
`game` フォルダを作って `Game.ts` を書く（全文は `code/game/Game.ts`）。
Three.js で何かを表示するには、次の **3点セット** が必ず要る。

| 名前 | たとえると | コード |
|---|---|---|
| シーン（Scene） | 物を置く舞台 | `new THREE.Scene()` |
| カメラ（Camera） | 舞台を見る目 | `new THREE.PerspectiveCamera(75, 縦横比, 0.05, 200)` |
| レンダラー（Renderer） | 見えたものを `<canvas>` に描く係 | `new THREE.WebGLRenderer()` |

そこに置くものは **Mesh ＝ 形（Geometry）＋見た目（Material）** の組み合わせ。
```ts
this.box = new THREE.Mesh(
  new THREE.BoxGeometry(1, 1, 1),                           // 形：1m の立方体
  new THREE.MeshStandardMaterial({ color: 0xb08a55 }),      // 見た目：光に反応する素材
);
```

書く順番（ここを動画で1つずつ書いていく）：
1. レンダラーを作って、`<canvas>` を画面に貼る
2. カメラを目の高さ（1.6m）に置いて、箱の方を向かせる
3. 空の色・光（空の光＋太陽）・床・箱を置く
4. 画面の大きさが変わったら合わせる `resize`
5. 毎フレーム呼ばれる `loop`。箱を少し回して、描く
6. 後片付けの `dispose`

ポイント：
- `MeshStandardMaterial` は光に反応する素材なので、**光を置かないと真っ暗**になる
- 回す量に「前のフレームからの経過秒数（`dt`）」を掛けると、パソコンの速さに関係なく同じ速さで回る
- 影を出すには3か所の設定が要る：レンダラー（`shadowMap.enabled`）・光（`castShadow`）・物（箱は `castShadow`、床は `receiveShadow`）

### 6. React に埋め込む `components/GameCanvas.tsx`
```tsx
"use client"; // ブラウザで動く部品だと Next.js に伝える（window や canvas を使うため）

import { useEffect, useRef } from "react";
import { Game } from "@/game/Game";

export default function GameCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 画面に <div> が表示されてから、その中にゲームを作る
    const game = new Game(containerRef.current!);
    // 画面から外れるときの後片付け
    return () => game.dispose();
  }, []);

  return <div ref={containerRef} style={{ position: "fixed", inset: 0 }} />;
}
```
- Next.js の部品は、何もしないと**サーバー側で**作られる。サーバーには画面も `window` もないので、3D は描けない。先頭の `"use client"` で「これはブラウザで動かす部品」と伝える
- `useEffect` の中身は、画面が表示されたあとにブラウザで動く。だからここでゲームを作る

### 7. ページに置く `app/page.tsx`
```tsx
import GameCanvas from "@/components/GameCanvas";

export default function Home() {
  return <GameCanvas />;
}
```
ブラウザを見て、箱が回っていれば完成。

---

## つまずきポイント（実際に再現して確認済み）

### `"use client"` を書き忘れる → エラー画面
```
You're importing a module that depends on `useEffect` into a React Server Component module.
This API is only available in Client Components. To fix, mark the file (or its parent) with the "use client" directive.
```
エラー文にそのまま直し方が書いてある。`GameCanvas.tsx` の1行目に `"use client";` を足す。

### 後片付け（`return () => game.dispose()`）を書き忘れる → canvas が2枚できる
開発中の React は、わざと「部品を作る→外す→もう一度作る」を1回やって、後片付け忘れを見つけやすくしている。後片付けがないと、1回目のゲームが残ったまま2つ目が作られ、`<canvas>` が2枚になる（見た目は1枚に見えても、裏で2つのゲームが動いている）。
ブラウザの開発者ツール（F12）で `document.querySelectorAll("canvas").length` と打つと確かめられる。正しく書けていれば `1`。

---

## 動画の構成案（10〜15分）
1. **(0:00)** 完成品のゲームを15秒見せる → 「今日はこの土台、回る箱まで」
2. **(0:30)** プロジェクト作成と Three.js のインストール
3. **(2:00)** 3点セット（舞台・カメラ・描く係）を図で説明しながら `Game.ts` を書く
4. **(7:00)** `GameCanvas.tsx` で React に埋め込む。`"use client"` をわざと消してエラーを見せる
5. **(10:00)** 箱が回る！ → 後片付けを消して canvas が2枚になるのを見せる
6. **(12:00)** まとめと次回予告（「次は、この世界を自分で歩き回る」）

## 記事の構成案
1. このシリーズについて（AI が作った FPS を、人間が1から作り直す）
2. 今回のゴール（完成画面）
3. 手順 1〜7（この手順書をもとに、コードは要点だけ載せる）
4. つまずきポイント2つ
5. 今回の完成コード（GitHub に置くなら、その回の時点へのリンク）
6. 動画へのリンクと次回予告

## 次回（第2回）につながるところ
- `Game.ts` に「キー入力」「マウスで視点」「箱にぶつかる」を足していく
- 回る箱は消して、代わりに遮蔽物の箱を並べる
