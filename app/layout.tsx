import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WEB FPS",
  description: "ブラウザで遊べるFPS（Three.js + Next.js）",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
