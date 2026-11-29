// Notificações do Hub instalado no celular
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Rasta Hale Hub", body: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || "Rasta Hale Hub", {
      body: d.body || "",
      icon: "/app-icon-192.png",
      badge: "/app-badge.png",
      image: d.image,
      tag: d.tag,
      renotify: !!d.tag,
      data: { url: d.url || "/" },
    });
    // Hub aberto na tela: toca o som de moeda
    if (d.coin) {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of list) c.postMessage({ type: "coin" });
    }
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of list) {
      if ("focus" in c) { await c.focus(); if ("navigate" in c) await c.navigate(url).catch(() => null); return; }
    }
    await self.clients.openWindow(url);
  })());
});
