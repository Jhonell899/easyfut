/**
 * Emite un tono corto de aviso usando Web Audio API (sin archivos de audio externos).
 * Falla en silencio si el navegador bloquea el audio antes de interacción.
 */
export function pitarAviso(frecuencia = 880) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = frecuencia;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.5);
  } catch {}
}
