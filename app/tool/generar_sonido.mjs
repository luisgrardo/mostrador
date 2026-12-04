// Genera assets/sonidos/pagado.wav: campanita ascendente (Do6-Mi6-Sol6-Do7) sintetizada, original de Mostrador.
// Uso: node tool/generar_sonido.mjs
import { writeFileSync } from 'node:fs';

const tasa = 44100;
const notas = [
  [1046.5, 0.0],
  [1318.5, 0.09],
  [1568.0, 0.18],
  [2093.0, 0.27],
];
const duracion = 1.2;
const n = Math.floor(tasa * duracion);
const muestras = new Float32Array(n);
for (const [f, inicio] of notas) {
  const i0 = Math.floor(inicio * tasa);
  for (let i = i0; i < n; i++) {
    const t = (i - i0) / tasa;
    const env = Math.min(1, t / 0.005) * Math.exp(-t * 5.5);
    // fundamental + armónico suave para timbre de campana
    muestras[i] += env * (Math.sin(2 * Math.PI * f * t) * 0.6 + Math.sin(2 * Math.PI * f * 2.01 * t) * 0.15);
  }
}
let pico = 0;
for (const m of muestras) pico = Math.max(pico, Math.abs(m));
const datos = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++) datos.writeInt16LE(Math.round((muestras[i] / pico) * 0.85 * 32767), i * 2);

const cab = Buffer.alloc(44);
cab.write('RIFF', 0);
cab.writeUInt32LE(36 + datos.length, 4);
cab.write('WAVE', 8);
cab.write('fmt ', 12);
cab.writeUInt32LE(16, 16);
cab.writeUInt16LE(1, 20); // PCM
cab.writeUInt16LE(1, 22); // mono
cab.writeUInt32LE(tasa, 24);
cab.writeUInt32LE(tasa * 2, 28);
cab.writeUInt16LE(2, 32);
cab.writeUInt16LE(16, 34);
cab.write('data', 36);
cab.writeUInt32LE(datos.length, 40);
writeFileSync(new URL('../assets/sonidos/pagado.wav', import.meta.url), Buffer.concat([cab, datos]));
console.log('assets/sonidos/pagado.wav listo');
