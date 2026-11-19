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
