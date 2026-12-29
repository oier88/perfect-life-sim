# Auditoria Estadistica Masiva — Perfect Life v1.3.2

- **Partidas totales simuladas:** 100.000 (20.000 por modo: 2J, 3J, 4J, 5J y 6J)
- **Asientos totales analizados:** 400.000
- **Tiempo total de ejecucion:** 45.0s
- **Fuente de datos:** `public/perfect_life_v1.3.2.json`

## A. Picos de recursos (validacion del tarjeton fisico 0-25) y Salud Fisica

### A.1 Picos maximos alcanzados en cualquier momento de la partida (global y por modo)

| Modo | Recurso | Media pico | p95 | p99 | p99.9 | Max abs | >15 | >20 | >25 | >30 |
|------|---------|-----------:|----:|----:|------:|--------:|----:|----:|----:|----:|
| **Global** | **Dinero** | 7.54 | 16 | 20 | 26 | 38 | 5.17% | 0.91% | 0.11% | 0.01% |
| **Global** | **Tiempo Libre** | 8.00 | 16 | 21 | 26 | 35 | 6.27% | 1.07% | 0.12% | 0.01% |
| **Global** | **Salud Mental** | 7.46 | 16 | 20 | 25 | 35 | 5.03% | 0.80% | 0.08% | 0.00% |
| 2J | Dinero | 7.71 | 16 | 21 | 27 | 35 | 6.25% | 1.22% | 0.21% | 0.03% |
| 2J | Tiempo Libre | 7.81 | 17 | 21 | 26 | 31 | 6.75% | 1.24% | 0.16% | 0.00% |
| 2J | Salud Mental | 7.45 | 16 | 20 | 24 | 29 | 5.32% | 0.81% | 0.06% | 0.00% |
| 3J | Dinero | 7.40 | 16 | 21 | 26 | 36 | 5.35% | 1.05% | 0.14% | 0.01% |
| 3J | Tiempo Libre | 7.93 | 16 | 21 | 26 | 32 | 6.06% | 1.11% | 0.14% | 0.01% |
| 3J | Salud Mental | 7.30 | 15 | 20 | 25 | 31 | 4.90% | 0.92% | 0.10% | 0.00% |
| 4J | Dinero | 7.38 | 15 | 20 | 26 | 38 | 4.90% | 0.92% | 0.11% | 0.00% |
| 4J | Tiempo Libre | 7.98 | 16 | 21 | 26 | 34 | 6.05% | 1.07% | 0.14% | 0.01% |
| 4J | Salud Mental | 7.31 | 15 | 20 | 25 | 31 | 4.78% | 0.75% | 0.07% | 0.00% |
| 5J | Dinero | 7.60 | 16 | 20 | 25 | 36 | 5.11% | 0.87% | 0.09% | 0.01% |
| 5J | Tiempo Libre | 8.07 | 16 | 21 | 26 | 35 | 6.38% | 1.09% | 0.12% | 0.01% |
| 5J | Salud Mental | 7.56 | 16 | 20 | 25 | 35 | 5.20% | 0.83% | 0.08% | 0.01% |
| 6J | Dinero | 7.62 | 15 | 20 | 25 | 35 | 4.94% | 0.77% | 0.08% | 0.01% |
| 6J | Tiempo Libre | 8.05 | 16 | 20 | 26 | 35 | 6.27% | 0.99% | 0.10% | 0.01% |
| 6J | Salud Mental | 7.56 | 16 | 20 | 25 | 33 | 5.02% | 0.73% | 0.07% | 0.00% |

### A.2 Salud Fisica y desborde 1:1 en tope 10 SF

| Modo | SF media final | % Penalizados (<8 o <7 Perro) | % Jugadores con desborde 10 SF | Desbordes/partida (media) |
|------|---------------:|------------------------------:|-------------------------------:|--------------------------:|
| 2J | 7.65 | 36.40% | 57.59% | 2.01 |
| 3J | 7.72 | 34.57% | 59.16% | 3.09 |
| 4J | 7.74 | 34.05% | 59.57% | 4.16 |
| 5J | 7.78 | 33.29% | 59.44% | 5.20 |
| 6J | 7.79 | 32.74% | 59.88% | 6.30 |
| **Global** | **7.75** | **33.78%** | **59.37%** | **4.15** |

## B. Balance global (tasa de victoria normalizada: equilibrio = 1.00x)

### B.1 Los 10 Personajes (multiplicador de victoria respecto al esperado `1/N`)

| Personaje | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | Ptos medios |
|-----------|-----------:|-------:|-------:|-------:|-------:|-------:|------------:|
| La Influencer | **1.07x** | 1.05x | 1.03x | 1.09x | 1.07x | 1.08x | 47.2 |
| El Coach de LinkedIn | **1.06x** | 1.07x | 1.05x | 1.04x | 1.06x | 1.07x | 47.5 |
| El Montañero | **1.04x** | 0.99x | 1.03x | 1.04x | 1.06x | 1.09x | 46.9 |
| La Fiestera | **1.04x** | 1.00x | 1.04x | 1.03x | 1.05x | 1.07x | 46.5 |
| El Criptobro | **1.03x** | 0.98x | 1.02x | 1.02x | 1.06x | 1.07x | 46.9 |
| La Perroflauta | **1.01x** | 1.03x | 1.03x | 1.00x | 1.01x | 1.00x | 46.4 |
| El Tradicional | **0.96x** | 0.96x | 0.95x | 0.97x | 0.94x | 0.97x | 45.9 |
| El Amigo Rata | **0.96x** | 0.97x | 0.99x | 0.95x | 0.94x | 0.93x | 45.9 |
| La Funcionaria | **0.93x** | 0.93x | 0.93x | 0.94x | 0.94x | 0.92x | 46.2 |
| La Hippie | **0.91x** | 1.01x | 0.93x | 0.92x | 0.86x | 0.82x | 45.9 |

### B.2 Los 12 Suenos Secretos (victoria normalizada, % eleccion en draft y % objetivo)

| Sueno Secreto | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | % Elegido draft | % Objetivo |
|---------------|-----------:|-------:|-------:|-------:|-------:|-------:|----------------:|-----------:|
| Bohemio | **1.20x** | 1.08x | 1.20x | 1.25x | 1.23x | 1.23x | 59.2% | 82.9% |
| Que me quiten lo bailao | **1.14x** | 1.08x | 1.10x | 1.13x | 1.17x | 1.23x | 72.0% | 74.6% |
| Paz Interior | **1.07x** | 1.01x | 1.05x | 1.09x | 1.12x | 1.10x | 48.7% | 64.5% |
| Nómada Digital | **1.05x** | 1.00x | 1.04x | 1.03x | 1.08x | 1.11x | 65.9% | 78.9% |
| Millonario en Terapia | **1.03x** | 0.97x | 1.00x | 1.06x | 1.06x | 1.08x | 59.4% | 77.7% |
| Coleccionista de Logros | **1.00x** | 1.06x | 1.06x | 1.06x | 0.93x | 0.88x | 35.7% | 81.6% |
| Señor/a de su Casa | **0.98x** | 0.98x | 0.99x | 1.01x | 0.95x | 1.00x | 41.5% | 82.3% |
| Eterna Juventud | **0.96x** | 1.07x | 1.07x | 0.98x | 0.87x | 0.83x | 40.6% | 55.1% |
| El Rentista | **0.94x** | 0.94x | 0.95x | 0.94x | 0.94x | 0.93x | 44.4% | 70.1% |
| Compartir es vivir | **0.83x** | N/A | 0.90x | 0.86x | 0.80x | 0.78x | 28.4% | 85.3% |
| El Equilibrista | **0.82x** | 0.78x | 0.77x | 0.80x | 0.89x | 0.88x | 49.8% | 61.3% |
| Alma Libre | **0.68x** | N/A | 0.82x | 0.70x | 0.60x | 0.53x | 52.1% | 87.5% |

### B.3 Pares Personaje x Sueno Secreto (con draft activo, muestra >= 500 partidas)

- **Rango total de pares validos (109 pares con n >= 500):** minimo **0.56x** a maximo **1.38x**

**Top 10 pares (mayor tasa de victoria normalizada):**

| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |
|---|-----------|---------------|-------------:|---------:|
| 1 | La Fiestera | Que me quiten lo bailao | **1.38x** | 6778 |
| 2 | La Perroflauta | Bohemio | **1.37x** | 6229 |
| 3 | La Fiestera | Bohemio | **1.28x** | 5710 |
| 4 | El Coach de LinkedIn | Bohemio | **1.25x** | 6162 |
| 5 | El Montañero | Bohemio | **1.24x** | 3617 |
| 6 | La Influencer | El Rentista | **1.23x** | 6172 |
| 7 | La Influencer | Nómada Digital | **1.21x** | 3806 |
| 8 | El Amigo Rata | Bohemio | **1.20x** | 1229 |
| 9 | La Perroflauta | Paz Interior | **1.18x** | 5349 |
| 10 | El Montañero | Millonario en Terapia | **1.18x** | 3634 |

**Bottom 10 pares (menor tasa de victoria normalizada):**

| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |
|---|-----------|---------------|-------------:|---------:|
| 1 | La Funcionaria | Alma Libre | **0.56x** | 2769 |
| 2 | La Hippie | Alma Libre | **0.57x** | 4943 |
| 3 | La Perroflauta | Alma Libre | **0.58x** | 4483 |
| 4 | La Hippie | El Equilibrista | **0.61x** | 1334 |
| 5 | El Tradicional | Alma Libre | **0.61x** | 3191 |
| 6 | El Montañero | Alma Libre | **0.63x** | 1779 |
| 7 | La Funcionaria | Compartir es vivir | **0.70x** | 2957 |
| 8 | El Tradicional | El Equilibrista | **0.71x** | 4014 |
| 9 | El Montañero | Señor/a de su Casa | **0.72x** | 1303 |
| 10 | La Fiestera | El Rentista | **0.72x** | 3074 |

### B.4 Sesgo de asiento (Jugador Inicial)

| Modo | J1 | J2 | J3 | J4 | J5 | J6 | Esperado |
|------|---:|---:|---:|---:|---:|---:|---------:|
| 2J | 51.75% | 48.24% | - | - | - | - | 50.00% |
| 3J | 31.58% | 33.15% | 35.27% | - | - | - | 33.33% |
| 4J | 24.27% | 24.97% | 25.23% | 25.53% | - | - | 25.00% |
| 5J | 20.26% | 19.48% | 18.05% | 19.79% | 22.41% | - | 20.00% |
| 6J | 16.64% | 14.35% | 15.09% | 16.87% | 17.88% | 19.17% | 16.67% |

## C. Hitos de Vida (24 Hitos)

| Modo | Media Hitos/jugador | % Llegan a tope 4 Hitos | % Mazo 24 Hitos agotado | % Escaparate vacio (24/24) |
|------|--------------------:|------------------------:|------------------------:|---------------------------:|
| 2J | 2.48 | 28.24% | 0.00% | 0.00% |
| 3J | 2.51 | 27.47% | 0.00% | 0.00% |
| 4J | 2.54 | 27.88% | 0.00% | 0.00% |
| 5J | 2.58 | 29.10% | 0.00% | 0.00% |
| 6J | 2.58 | 28.87% | 5.25% | 0.03% |
| **Global** | **2.55** | **28.46%** | **1.05%** | **0.01%** |

### C.1 Tabla de los 24 Hitos (frecuencia de compra y victoria normalizada al poseerlo)

| Hito | Nivel | Frec. compra (% partidas) | Victoria al poseerlo (x) | Nota |
|------|------:|--------------------------:|-------------------------:|------|
| Perro adoptado | N1 | 51.1% | 1.03x |  |
| Robot aspirador | N1 | 50.0% | 1.15x |  |
| Gimnasio al que sí vas | N1 | 49.9% | 1.04x |  |
| **Gestor de confianza** | N1 | 49.3% | 0.95x | Ajustado en v1.3.2 |
| **Teletrabajo 100%** | N1 | 48.8% | 1.08x | Ajustado en v1.3.2 |
| Vecino que te recoge los paquetes | N1 | 48.7% | 1.07x |  |
| Certificado digital | N1 | 48.5% | 1.00x |  |
| Aprobar las oposiciones | N2 | 47.8% | 1.15x |  |
| Hipoteca a tipo fijo | N2 | 46.7% | 1.09x |  |
| **Negocio propio** | N2 | 46.1% | 0.95x | Ajustado en v1.3.2 |
| Jornada de 4 días | N2 | 45.9% | 1.01x |  |
| **Furgoneta camperizada** | N2 | 44.0% | 0.99x | Ajustado en v1.3.2 |
| Grupo de WhatsApp que sí queda | N1 | 43.2% | 0.97x |  |
| Terapia semanal | N2 | 43.1% | 1.02x |  |
| Fisio en nómina | N2 | 41.6% | 0.94x |  |
| Plan de pensiones privado | N2 | 41.0% | 1.13x |  |
| Voluntariado | N2 | 37.1% | 1.04x |  |
| **Círculo de amigos sanos** | N1 | 37.0% | 0.94x | Ajustado en v1.3.2 |
| Huerto urbano | N1 | 36.2% | 1.05x |  |
| Año en el extranjero | N2 | 35.8% | 1.19x |  |
| Piso en propiedad | N2 | 33.4% | 1.15x |  |
| Hacer la 13-14 | N1 | 32.6% | 0.97x |  |
| Coche familiar | N2 | 32.0% | 1.17x |  |
| Fondo indexado | N1 | 30.9% | 0.94x |  |

## D. Componentes fisicos, jugabilidad y casos limite

### D.1 Pactos simultaneos (cubos fisicos), Punaladas y Rebotes

| Modo | Pactos/partida | % Apunalados | Pacto solitario + nuevo compartido mismo tipo | Max Pactos/jugador (p95 / p99 / max) | Max Pactos mesa (p95 / p99 / max) | Max cadena Abogado | Max cadena Perreria |
|------|---------------:|-------------:|----------------------------------------------:|-------------------------------------:|----------------------------------:|-------------------:|--------------------:|
| 2J | 1.89 | 49.3% | 2121 (10.61%) | 3 / 4 / **5** | 3 / 4 / **5** | 4 | 1 |
| 3J | 2.73 | 45.3% | 2739 (13.69%) | 4 / 4 / **6** | 5 / 6 / **8** | 3 | 1 |
| 4J | 3.79 | 43.9% | 3729 (18.64%) | 4 / 5 / **7** | 7 / 8 / **12** | 3 | 1 |
| 5J | 5.23 | 42.4% | 5236 (26.18%) | 4 / 5 / **7** | 8 / 9 / **11** | 3 | 1 |
| 6J | 6.29 | 42.6% | 6334 (31.67%) | 4 / 5 / **8** | 9 / 10 / **12** | 3 | 1 |

### D.2 Mazo Principal (92 cartas): rebarajados y Fase de Cartas

| Modo | Rebarajados medios | Rebarajados max | Mazo+descarte vacio | 1 Carta | Combo 2 | Combo 3 | Descarte | Pasar |
|------|-------------------:|----------------:|--------------------:|--------:|--------:|--------:|---------:|------:|
| 2J | 0.00 | 0 | 0 | 62.3% | 26.7% | 4.1% | 2.3% | 4.6% |
| 3J | 0.00 | 0 | 0 | 63.3% | 24.7% | 4.2% | 3.3% | 4.6% |
| 4J | 0.00 | 0 | 0 | 63.0% | 24.6% | 4.4% | 3.6% | 4.5% |
| 5J | 0.01 | 1 | 0 | 62.9% | 24.9% | 4.5% | 3.3% | 4.4% |
| 6J | 0.81 | 1 | 0 | 62.5% | 24.7% | 4.6% | 3.9% | 4.4% |

**Top 10 cartas con mayor % de descarte frente a jugadas (deteccion de cartas muertas):**

| Carta | Tipo | Jugadas | Descartadas | % Descarte |
|-------|------|--------:|------------:|-----------:|
| Contagiar el catarro | escudo | 17.912 | 9146 | 33.8% |
| Volverse a casa de los padres | escudo | 19.650 | 9019 | 31.5% |
| Es que justo ese finde trabajo | escudo | 20.625 | 8760 | 29.8% |
| El príncipe nigeriano | diablillo | 40.398 | 14.051 | 25.8% |
| Ibuprofeno de 600 | escudo | 54.787 | 15.943 | 22.5% |
| Matrimonio | pacto | 142.058 | 39.260 | 21.7% |
| Gotera en casa | diablillo | 44.121 | 11.780 | 21.1% |
| Viaje de colegas | pacto | 144.838 | 37.796 | 20.7% |
| Intoxicación en el buffet libre | diablillo | 44.473 | 11.531 | 20.6% |
| Startup en el garaje | pacto | 146.451 | 37.802 | 20.5% |

### D.3 Uso del nuevo Plan B en casillas de intercambio

| Modo | Intercambio principal | Plan B (+1 recurso casilla) | Plan B (robar 1 carta) |
|------|----------------------:|----------------------------:|-----------------------:|
| 2J | 46.0% | 26.1% | 27.9% |
| 3J | 46.3% | 26.1% | 27.5% |
| 4J | 46.4% | 26.0% | 27.6% |
| 5J | 46.9% | 25.4% | 27.7% |
| 6J | 47.0% | 25.4% | 27.6% |
| **Global** | **46.7%** | **25.7%** | **27.7%** |

### D.4 Puntuaciones y empates (validacion de criterios de desempate)

| Modo | Media 1.o | Media Ultimo | Margen 1.o-2.o | % Empate puntos | Resuelto por Hitos | Resuelto por SF | Empate exacto sin resolver |
|------|----------:|-------------:|---------------:|----------------:|-------------------:|----------------:|---------------------------:|
| 2J | 51.4 | 40.1 | 11.29 | 2.83% | 2.17% | 0.53% | 0.125% (25) |
| 3J | 51.9 | 39.2 | 6.23 | 5.56% | 4.02% | 1.16% | 0.385% (77) |
| 4J | 53.0 | 38.5 | 4.81 | 8.14% | 6.19% | 1.54% | 0.415% (83) |
| 5J | 54.8 | 38.8 | 4.10 | 9.38% | 6.99% | 1.88% | 0.510% (102) |
| 6J | 55.3 | 38.2 | 3.66 | 10.40% | 7.66% | 2.13% | 0.620% (124) |
| **Global** | - | - | - | **7.26%** | **5.41%** | **1.44%** | **0.411% (411)** |
