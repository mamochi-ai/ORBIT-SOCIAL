import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ORBIT SOCIAL",
    short_name: "ORBIT",
    lang: "ja",
    start_url: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#11141D",
    theme_color: "#11141D",
    icons: [
      { src: "/orbit/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/orbit/app-icon.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
