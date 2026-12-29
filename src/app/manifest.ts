import type { MetadataRoute } from "next";

// O Hub instalado no celular (Adicionar à Tela de Início): ícone preto com o leão branco
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Rasta Hub",
    short_name: "Rasta Hub",
    id: "/",
    description: "Vendas, pedidos, clube e lucro da Rasta Hale",
    start_url: "/",
    orientation: "portrait",
    scope: "/",
    display: "standalone",
    background_color: "#1b1e25",
    theme_color: "#1b1e25",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon-mask.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // segurando o ícone do app aparecem esses atalhos
    shortcuts: [
      { name: "Pedidos", url: "/pedidos", icons: [{ src: "/app-icon-192.png", sizes: "192x192" }] },
      { name: "Clube", url: "/clube", icons: [{ src: "/app-icon-192.png", sizes: "192x192" }] },
      { name: "Financeiro", url: "/financeiro", icons: [{ src: "/app-icon-192.png", sizes: "192x192" }] },
      { name: "Saúde da Hub", url: "/saude", icons: [{ src: "/app-icon-192.png", sizes: "192x192" }] },
    ],
  };
}
