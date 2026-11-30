"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Map as MapaLeaflet, LayerGroup } from "leaflet";
import { soles } from "@/lib/horario";
import { DEPORTES, type Cancha } from "@/components/TarjetaCancha";

function escaparHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Mapa interactivo de canchas filtradas usando Leaflet y OpenStreetMap.
 * Muestra pines con precio mínimo, distrito y enlace directo para reservar.
 */
export default function MapaCanchas({
  canchas,
  miUbicacion,
}: {
  canchas: Cancha[];
  miUbicacion?: { lat: number; lng: number } | null;
}) {
  const caja = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaLeaflet | null>(null);
  const capaPines = useRef<LayerGroup | null>(null);

  const conCoords = canchas.filter((c) => c.latitud != null && c.longitud != null);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelado || !caja.current || mapa.current) return;

      const centro: [number, number] = miUbicacion
        ? [miUbicacion.lat, miUbicacion.lng]
        : conCoords.length > 0
          ? [Number(conCoords[0].latitud), Number(conCoords[0].longitud)]
          : [-12.0464, -77.0428]; // Lima

      const m = L.map(caja.current, { zoomControl: true }).setView(centro, 12);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap",
        maxZoom: 19,
      }).addTo(m);

      mapa.current = m;
      capaPines.current = L.layerGroup().addTo(m);
    })();

    return () => {
      cancelado = true;
      mapa.current?.remove();
      mapa.current = null;
      capaPines.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelado || !mapa.current || !capaPines.current) return;

      const grupo = capaPines.current;
      grupo.clearLayers();

      const puntos: [number, number][] = [];

      if (miUbicacion) {
        const p: [number, number] = [miUbicacion.lat, miUbicacion.lng];
        puntos.push(p);
        L.circleMarker(p, {
          radius: 8,
          color: "#ffffff",
          weight: 2,
          fillColor: "#0EA5E9",
          fillOpacity: 1,
        })
          .bindPopup("<strong>Tu ubicación</strong>")
          .addTo(grupo);
      }

      for (const c of conCoords) {
        const lat = Number(c.latitud);
        const lng = Number(c.longitud);
        puntos.push([lat, lng]);

        const precios = (c.franjas ?? []).map((f) => Number(f.precio_hora)).filter((n) => n > 0);
        const minPrecio = precios.length ? Math.min(...precios) : null;
        const deporte = DEPORTES[c.deporte] ?? c.deporte;

        const html = `
          <div style="min-width:170px;font-family:system-ui,sans-serif">
            <div style="font-weight:800;font-size:14px;color:#1B1B1B;margin-bottom:2px">${escaparHtml(c.nombre)}</div>
            <div style="font-size:12px;color:#5A5A5A;margin-bottom:6px">${escaparHtml(deporte)} · ${escaparHtml(c.distrito)}</div>
            ${minPrecio !== null ? `<div style="font-weight:700;font-size:13px;color:#6D28D9;margin-bottom:8px">Desde ${escaparHtml(soles(minPrecio))}/h</div>` : ""}
            <a href="/c/${encodeURIComponent(c.slug)}" style="display:inline-block;background:#6D28D9;color:#fff;padding:6px 12px;border-radius:8px;font-size:12px;font-weight:700;text-decoration:none">Ver horarios →</a>
          </div>
        `;

        L.circleMarker([lat, lng], {
          radius: 10,
          color: "#ffffff",
          weight: 2.5,
          fillColor: "#6D28D9",
          fillOpacity: 0.95,
        })
          .bindPopup(html)
          .addTo(grupo);
      }

      if (puntos.length > 1) {
        mapa.current.fitBounds(L.latLngBounds(puntos), { padding: [36, 36], maxZoom: 14 });
      } else if (puntos.length === 1) {
        mapa.current.setView(puntos[0], 14);
      }
    })();

    return () => {
      cancelado = true;
    };
  }, [conCoords, miUbicacion]);

  if (conCoords.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Ninguna de las canchas filtradas tiene coordenadas registradas en el mapa todavía.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div ref={caja} className="relative z-0 h-[420px] w-full sm:h-[480px]" aria-label="Mapa interactivo de canchas" />
      <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
        <span>Mostrando {conCoords.length} {conCoords.length === 1 ? "cancha" : "canchas"} en el mapa</span>
        <span>Toca un punto morado para ver precios y reservar</span>
      </div>
    </div>
  );
}
