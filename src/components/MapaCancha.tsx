"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Map as MapaLeaflet } from "leaflet";

/**
 * Mapa fijo con el pin de la cancha (solo para mirar; "Cómo llegar" abre Google Maps).
 * Lleva solo un crédito corto a OpenStreetMap, que su licencia pide mostrar junto al mapa.
 */
export default function MapaCancha({ lat, lng, nombre }: { lat: number; lng: number; nombre: string }) {
  const caja = useRef<HTMLDivElement>(null);

  // Leaflet solo funciona en el navegador
  useEffect(() => {
    let cancelado = false;
    let mapa: MapaLeaflet | null = null;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelado || !caja.current) return;
      mapa = L.map(caja.current, {
        zoomControl: false,
        attributionControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        touchZoom: false,
        boxZoom: false,
        keyboard: false,
      }).setView({ lat, lng }, 16);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(mapa);
      L.control
        .attribution({ prefix: false })
        .addAttribution(
          '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>'
        )
        .addTo(mapa);
      const icono = L.divIcon({
        className: "",
        html: `<svg width="32" height="40" viewBox="0 0 24 30" style="filter:drop-shadow(0 2px 2px rgba(0,0,0,.35))"><path d="M12 0C5.4 0 0 5.2 0 11.7 0 20.4 12 30 12 30s12-9.6 12-18.3C24 5.2 18.6 0 12 0z" fill="#6D28D9"/><circle cx="12" cy="11.5" r="4.5" fill="#fff"/></svg>`,
        iconSize: [32, 40],
        iconAnchor: [16, 40],
      });
      L.marker({ lat, lng }, { icon: icono, interactive: false, keyboard: false }).addTo(mapa);
    })();
    return () => {
      cancelado = true;
      mapa?.remove();
    };
  }, [lat, lng]);

  // "relative z-0": las capas de Leaflet no se montan sobre la barra fija de reservar
  return <div ref={caja} role="img" aria-label={`Mapa de ${nombre}`} className="relative z-0 h-44 w-full bg-[#EEF2EF]" />;
}
