// Service worker de EasyFut: muestra los avisos push (migración 033) aunque la app esté cerrada.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Solo rutas de EasyFut ("/r/ABC", "/panel"): nunca otra página
function rutaSegura(url) {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/";
}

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
      // PNG: Chrome en Android no muestra íconos SVG en los avisos
      icon: "/iconos/192",
      badge: "/iconos/192",
      tag: d.tag || undefined,
      renotify: !!d.tag,
      data: { url: rutaSegura(d.url) },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = rutaSegura(e.notification.data && e.notification.data.url);
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ventanas) => {
      for (const v of ventanas) {
        if (new URL(v.url).pathname === url && "focus" in v) return v.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
