import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ORBIT SOCIAL",
  description: "複数のThreadsメディアを1人で運営するための日本語PWA",
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/orbit/favicon.png", type: "image/png" }], apple: [{ url: "/orbit/icon-180.png", sizes: "180x180" }] },
  appleWebApp: { capable: true, title: "ORBIT", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#11141D", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
