import type { MetadataRoute } from "next";

// O Hub instalado no celular (Adicionar à Tela de Início): ícone preto com o leão branco
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Rasta Hale Hub",
    short_name: "Rasta Hale",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#1b1e25",
    theme_color: "#1b1e25",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon-mask.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
