# Perfect Life (v1.3.2) — Juego Web y Simulador de Balance

Aplicación web estática de **Perfect Life v1.3.2** (2 a 6 jugadores), que combina:

1. **Juego de mesa digital completo**:
   - **Modo individual (1 humano contra 1–5 bots)**: 100% offline con control de ritmo (*Paso a paso*, *Lento*, *Normal*, *Rápido*).
   - **Multijugador entre dispositivos (WebRTC / PeerJS)**: partidas de 2 a 6 jugadores combinando amigos humanos y bots sin servidor propio ni base de datos. Incluye código corto de sala (`PL-XXXX`), enlace directo (`?room=PL-XXXX`), código QR generado localmente en SVG, privacidad estricta de mano y Sueño Secreto por jugador, reconexión por nombre y botón de respaldo *Ceder a Bot*.
2. **Simulador Monte Carlo y Auditoría**:
   - Ejecución masiva en Web Worker (100 / 1.000 / 5.000 partidas deterministas por semilla).
   - Gráficos interactivos, tablas ordenables de balance y exportación a CSV / JSON.
   - Auditoría cronológica de 1 partida e Inspector de datos para versiones `v1.0` a `v1.3.2`.

## Fuente de verdad de datos

El motor lee todas las reglas, costes, personajes, sueños, hitos, eventos y cartas dinámicamente desde:

- `public/perfect_life_v1.3.2.json`
- `public/card_texts_v1.3.2.json`

## Desarrollo en local

Requisitos: Node.js 20+ y npm.

```bash
npm install
npm run dev
```

## Tests y compilación

```bash
npm test
npm run build
```

El proyecto usa `base: './'` en `vite.config.ts`, por lo que la carpeta `dist/` puede desplegarse directamente en **GitHub Pages**, **Netlify** o cualquier alojamiento estático.

## Cómo jugar en multijugador

1. El **Anfitrión** pulsa **Crear sala multijugador**, configura el número total de jugadores (2 a 6), su nombre y Personaje.
2. Comparte el código de sala (por ejemplo `PL-7K4M`), el enlace directo o el código QR con los demás jugadores.
3. Cada **Invitado** abre el enlace o entra en **Unirse a una sala**, escribe su nombre y elige Personaje opcional.
4. Al pulsar **Iniciar partida**, las plazas vacías se rellenan automáticamente con bots. El motor corre en el dispositivo del Anfitrión y envía a cada invitado únicamente el estado público de la mesa junto a su mano privada, su Sueño Secreto y sus ventanas de decisión o reacción (Escudos y Pactos).
