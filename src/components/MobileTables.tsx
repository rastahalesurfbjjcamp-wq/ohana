"use client";
// No celular, cada linha de tabela vira um card: o título de cada coluna vai junto do valor.
// Marca a tabela com "mt" e cada célula com data-l (o CSS só muda o visual em telas até 860px).
import { useEffect } from "react";
import { usePathname } from "next/navigation";

function label(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>("main table").forEach((t) => {
    if (t.dataset.keep != null || t.closest(".sgrid, .mcal, .keep-table")) return;
    const heads = Array.from(t.querySelectorAll("thead tr:last-child th")).map((th) => (th.textContent ?? "").trim());
    if (!heads.length) return;
    t.classList.add("mt");
    t.querySelectorAll("tbody tr").forEach((tr) => {
      let i = 0;
      for (const td of Array.from(tr.children) as HTMLTableCellElement[]) {
        if (!td.hasAttribute("data-l")) td.setAttribute("data-l", heads[i] ?? "");
        i += td.colSpan || 1;
      }
    });
  });
}

export function MobileTables() {
  const path = usePathname();
  useEffect(() => {
    label(document);
    let t: ReturnType<typeof setTimeout> | null = null;
    const obs = new MutationObserver(() => {
      if (t) return;
      t = setTimeout(() => { t = null; label(document); }, 150);
    });
    const main = document.querySelector("main");
    if (main) obs.observe(main, { childList: true, subtree: true });
    return () => { obs.disconnect(); if (t) clearTimeout(t); };
  }, [path]);
  return null;
}
