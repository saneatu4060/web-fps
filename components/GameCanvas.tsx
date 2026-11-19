"use client";

import { useEffect, useRef, useState } from "react";
import { Game, type HudState } from "@/game/Game";
import styles from "./GameCanvas.module.css";

const BEST_KEY = "web-fps-best";

export default function GameCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [hud, setHud] = useState<HudState | null>(null);
  const [best, setBest] = useState(0);

  useEffect(() => {
    const game = new Game(containerRef.current!, setHud);
    gameRef.current = game;
    // 開発中だけ、ブラウザの開発者ツールからゲームを触れるようにする（動作確認用）
    if (process.env.NODE_ENV === "development") {
      (window as unknown as { __game?: Game }).__game = game;
    }
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setBest(Number(localStorage.getItem(BEST_KEY)) || 0);
    } catch {
      /* 保存領域が使えなくても遊べる */
    }
    return () => {
      game.dispose();
      gameRef.current = null;
    };
  }, []);

  // ゲームオーバー時に最高スコアを更新
  const status = hud?.status;
  const score = hud?.score ?? 0;
  useEffect(() => {
    if (status !== "over") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBest((prev) => {
      if (score <= prev) return prev;
      try {
        localStorage.setItem(BEST_KEY, String(score));
      } catch {
        /* 無視 */
      }
      return score;
    });
  }, [status, score]);

  const start = () => gameRef.current?.start();

  return (
    <div className={styles.root}>
      <div ref={containerRef} className={styles.canvas} />

      {hud && hud.status === "playing" && (
        <>
          <div key={`hit-${hud.hit}`} className={hud.hit > 0 ? styles.crosshairHit : styles.crosshair} />
          {hud.hurt > 0 && <div key={`hurt-${hud.hurt}`} className={styles.hurt} />}
          <div className={styles.score}>SCORE {hud.score}</div>
          <div className={styles.bottomLeft}>
            <div className={styles.label}>HP</div>
            <div className={styles.hpBar}>
              <div
                className={styles.hpFill}
                style={{ width: `${hud.hp}%`, background: hud.hp > 30 ? "#4ade80" : "#f87171" }}
              />
            </div>
            <div className={styles.value}>{hud.hp}</div>
          </div>
          <div className={styles.bottomRight}>
            {hud.reloading ? (
              <span className={styles.reloading}>リロード中…</span>
            ) : (
              <>
                <span className={styles.ammo}>{hud.ammo}</span>
                <span className={styles.ammoMax}> / 30</span>
                {hud.ammo === 0 && <div className={styles.reloading}>R でリロード</div>}
              </>
            )}
          </div>
        </>
      )}

      {hud && hud.status !== "playing" && (
        <div className={styles.overlay} onClick={start}>
          <div className={styles.panel}>
            {hud.status === "ready" && <h1>WEB FPS</h1>}
            {hud.status === "paused" && <h1>一時停止</h1>}
            {hud.status === "over" && (
              <>
                <h1>ゲームオーバー</h1>
                <p className={styles.result}>スコア {hud.score}</p>
              </>
            )}
            <p className={styles.best}>最高スコア {Math.max(best, hud.status === "over" ? hud.score : 0)}</p>
            <p className={styles.cta}>
              {hud.status === "ready" && "クリックしてスタート"}
              {hud.status === "paused" && "クリックして再開"}
              {hud.status === "over" && "クリックしてもう一度"}
            </p>
            <ul className={styles.help}>
              <li><b>マウス</b> 視点　<b>左クリック</b> 撃つ（押しっぱなしで連射）</li>
              <li><b>W A S D</b> 移動　<b>Shift</b> 走る　<b>Space</b> ジャンプ</li>
              <li><b>R</b> リロード　<b>Esc</b> 一時停止</li>
              <li>頭に当てると一撃で倒せます</li>
              <li>坂を登れば高台へ。赤い目が光ったドローンは急降下してきます</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
