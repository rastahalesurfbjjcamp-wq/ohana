// Aviso avulso no celular (novo acesso, embaixador). Vai para quem marcou "Avisos da equipe" em Notificações.
import { notifyRaw } from "./notify";

export async function pushcut(title: string, text: string) {
  return (await notifyRaw("aviso", title, text)) > 0;
}
