// Service worker de EasyFut: muestra los avisos push (migración 033) aunque la app esté cerrada.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { cuerpo: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    self.registration.showNotification(d.titulo || "EasyFut", {
      body: d.cuerpo || "",
      icon: "/icon.svg",
      badge: "/icon.svg",
      tag: d.tag || undefined,
      renotify: !!d.tag,
      data: { url: d.url || "/panel" },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/panel";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      for (const v of ventanas) {
        if (new URL(v.url).pathname === url && "focus" in v) return v.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
