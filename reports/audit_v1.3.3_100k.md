# Auditoria Estadistica Masiva — Perfect Life v1.3.3

- **Partidas totales simuladas:** 100.000 (20.000 por modo: 2J, 3J, 4J, 5J y 6J)
- **Asientos totales analizados:** 400.000
- **Tiempo total de ejecucion:** 43.9s
- **Fuente de datos:** `public/perfect_life_v1.3.2.json`

## A. Picos de recursos (validacion del tarjeton fisico 0-25) y Salud Fisica

### A.1 Picos maximos alcanzados en cualquier momento de la partida (global y por modo)

| Modo | Recurso | Media pico | p95 | p99 | p99.9 | Max abs | >15 | >20 | >25 | >30 |
|------|---------|-----------:|----:|----:|------:|--------:|----:|----:|----:|----:|
| **Global** | **Dinero** | 7.37 | 15 | 20 | 25 | 37 | 4.69% | 0.80% | 0.09% | 0.01% |
| **Global** | **Tiempo Libre** | 7.89 | 16 | 20 | 26 | 34 | 5.70% | 0.94% | 0.11% | 0.01% |
| **Global** | **Salud Mental** | 7.23 | 15 | 20 | 25 | 39 | 4.50% | 0.67% | 0.06% | 0.00% |
| 2J | Dinero | 7.77 | 16 | 21 | 27 | 35 | 6.36% | 1.35% | 0.19% | 0.02% |
| 2J | Tiempo Libre | 7.76 | 16 | 21 | 26 | 31 | 6.62% | 1.35% | 0.13% | 0.01% |
| 2J | Salud Mental | 7.46 | 16 | 20 | 25 | 32 | 5.38% | 0.81% | 0.07% | 0.01% |
| 3J | Dinero | 7.28 | 15 | 21 | 26 | 37 | 4.91% | 1.00% | 0.16% | 0.02% |
| 3J | Tiempo Libre | 7.77 | 16 | 20 | 26 | 33 | 5.42% | 0.94% | 0.13% | 0.01% |
| 3J | Salud Mental | 7.06 | 15 | 20 | 25 | 39 | 4.57% | 0.74% | 0.07% | 0.00% |
| 4J | Dinero | 7.22 | 15 | 20 | 25 | 32 | 4.38% | 0.75% | 0.09% | 0.00% |
| 4J | Tiempo Libre | 7.82 | 16 | 20 | 26 | 33 | 5.19% | 0.82% | 0.11% | 0.00% |
| 4J | Salud Mental | 7.07 | 15 | 19 | 25 | 31 | 4.13% | 0.61% | 0.06% | 0.00% |
| 5J | Dinero | 7.39 | 15 | 20 | 25 | 34 | 4.53% | 0.69% | 0.07% | 0.00% |
| 5J | Tiempo Libre | 7.97 | 16 | 20 | 26 | 32 | 5.81% | 0.95% | 0.13% | 0.01% |
| 5J | Salud Mental | 7.29 | 15 | 20 | 25 | 33 | 4.51% | 0.67% | 0.06% | 0.01% |
| 6J | Dinero | 7.37 | 15 | 19 | 24 | 31 | 4.36% | 0.63% | 0.05% | 0.00% |
| 6J | Tiempo Libre | 7.99 | 16 | 20 | 25 | 34 | 5.80% | 0.86% | 0.09% | 0.01% |
| 6J | Salud Mental | 7.30 | 15 | 19 | 24 | 36 | 4.41% | 0.63% | 0.06% | 0.00% |

### A.2 Salud Fisica y desborde 1:1 en tope 10 SF

| Modo | SF media final | % Penalizados (<8 o <7 Perro) | % Jugadores con desborde 10 SF | Desbordes/partida (media) |
|------|---------------:|------------------------------:|-------------------------------:|--------------------------:|
| 2J | 7.65 | 36.38% | 57.63% | 2.03 |
| 3J | 7.74 | 34.08% | 60.01% | 3.14 |
| 4J | 7.75 | 33.80% | 60.02% | 4.21 |
| 5J | 7.77 | 33.31% | 59.91% | 5.24 |
| 6J | 7.79 | 32.81% | 60.23% | 6.32 |
| **Global** | **7.76** | **33.68%** | **59.82%** | **4.19** |

## B. Balance global (tasa de victoria normalizada: equilibrio = 1.00x)

### B.1 Los 10 Personajes (multiplicador de victoria respecto al esperado `1/N`)

| Personaje | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | Ptos medios |
|-----------|-----------:|-------:|-------:|-------:|-------:|-------:|------------:|
| La Influencer | **1.09x** | 1.05x | 1.05x | 1.10x | 1.11x | 1.13x | 46.7 |
| El Coach de LinkedIn | **1.05x** | 1.10x | 1.06x | 1.04x | 1.02x | 1.01x | 46.7 |
| La Fiestera | **1.05x** | 0.96x | 1.07x | 1.06x | 1.09x | 1.05x | 46.0 |
| El Montañero | **1.03x** | 1.00x | 0.99x | 1.04x | 1.06x | 1.06x | 46.2 |
| El Amigo Rata | **1.02x** | 1.00x | 1.01x | 1.01x | 1.03x | 1.06x | 45.8 |
| El Criptobro | **1.01x** | 1.01x | 0.99x | 1.04x | 0.99x | 1.02x | 46.1 |
| El Tradicional | **1.00x** | 0.97x | 1.01x | 1.01x | 1.02x | 0.97x | 45.6 |
| La Perroflauta | **0.99x** | 0.98x | 1.00x | 0.98x | 0.98x | 0.98x | 45.9 |
| La Hippie | **0.89x** | 0.97x | 0.92x | 0.86x | 0.83x | 0.88x | 45.3 |
| La Funcionaria | **0.88x** | 0.94x | 0.89x | 0.86x | 0.87x | 0.85x | 45.4 |

### B.2 Los 12 Suenos Secretos (victoria normalizada, % eleccion en draft y % objetivo)

| Sueno Secreto | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | % Elegido draft | % Objetivo |
|---------------|-----------:|-------:|-------:|-------:|-------:|-------:|----------------:|-----------:|
| Alma Libre | **1.25x** | N/A | 1.25x | 1.27x | 1.23x | 1.25x | 73.0% | 88.2% |
| Que me quiten lo bailao | **1.12x** | 1.09x | 1.06x | 1.10x | 1.16x | 1.17x | 70.3% | 74.3% |
| Paz Interior | **1.02x** | 1.01x | 0.98x | 1.00x | 1.06x | 1.05x | 47.8% | 64.7% |
| Millonario en Terapia | **1.00x** | 0.99x | 1.01x | 0.97x | 1.01x | 1.01x | 59.0% | 76.4% |
| Nómada Digital | **0.99x** | 1.00x | 0.96x | 0.98x | 1.00x | 1.03x | 65.6% | 77.8% |
| Coleccionista de Logros | **0.99x** | 1.03x | 1.00x | 1.04x | 0.97x | 0.92x | 36.4% | 80.8% |
| Señor/a de su Casa | **0.98x** | 1.03x | 0.96x | 0.97x | 0.98x | 0.98x | 40.8% | 81.7% |
| Eterna Juventud | **0.95x** | 1.05x | 1.00x | 0.97x | 0.87x | 0.86x | 39.3% | 54.9% |
| El Equilibrista | **0.91x** | 0.85x | 0.81x | 0.88x | 0.97x | 1.05x | 49.1% | 58.8% |
| El Rentista | **0.89x** | 0.95x | 0.89x | 0.85x | 0.90x | 0.85x | 43.4% | 69.2% |
| Compartir es vivir | **0.84x** | N/A | 0.89x | 0.83x | 0.83x | 0.80x | 26.4% | 83.0% |
| Bohemio | **0.83x** | 0.98x | 0.90x | 0.80x | 0.75x | 0.71x | 48.9% | 80.4% |

### B.3 Pares Personaje x Sueno Secreto (con draft activo, muestra >= 500 partidas)

- **Rango total de pares validos (109 pares con n >= 500):** minimo **0.65x** a maximo **1.54x**

**Top 10 pares (mayor tasa de victoria normalizada):**

| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |
|---|-----------|---------------|-------------:|---------:|
| 1 | La Fiestera | Alma Libre | **1.54x** | 5649 |
| 2 | La Influencer | Alma Libre | **1.49x** | 4037 |
| 3 | El Amigo Rata | Alma Libre | **1.40x** | 5929 |
| 4 | La Fiestera | Que me quiten lo bailao | **1.33x** | 6496 |
| 5 | El Coach de LinkedIn | Alma Libre | **1.28x** | 3302 |
| 6 | El Coach de LinkedIn | Que me quiten lo bailao | **1.22x** | 4355 |
| 7 | La Perroflauta | Alma Libre | **1.18x** | 4631 |
| 8 | El Tradicional | Alma Libre | **1.16x** | 4518 |
| 9 | El Coach de LinkedIn | Coleccionista de Logros | **1.15x** | 638 |
| 10 | El Tradicional | Señor/a de su Casa | **1.15x** | 6718 |

**Bottom 10 pares (menor tasa de victoria normalizada):**

| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |
|---|-----------|---------------|-------------:|---------:|
| 1 | La Fiestera | El Rentista | **0.65x** | 3068 |
| 2 | La Perroflauta | Señor/a de su Casa | **0.67x** | 1183 |
| 3 | La Influencer | Bohemio | **0.68x** | 660 |
| 4 | La Hippie | Bohemio | **0.69x** | 5862 |
| 5 | La Hippie | Compartir es vivir | **0.70x** | 2167 |
| 6 | La Funcionaria | El Rentista | **0.70x** | 1309 |
| 7 | La Hippie | El Equilibrista | **0.70x** | 1300 |
| 8 | La Funcionaria | Compartir es vivir | **0.73x** | 2201 |
| 9 | El Montañero | Señor/a de su Casa | **0.73x** | 1231 |
| 10 | El Tradicional | El Rentista | **0.76x** | 5215 |

### B.4 Sesgo de asiento (Jugador Inicial)

| Modo | J1 | J2 | J3 | J4 | J5 | J6 | Esperado |
|------|---:|---:|---:|---:|---:|---:|---------:|
| 2J | 51.65% | 48.35% | - | - | - | - | 50.00% |
| 3J | 31.64% | 32.84% | 35.52% | - | - | - | 33.33% |
| 4J | 23.94% | 25.28% | 25.31% | 25.47% | - | - | 25.00% |
| 5J | 20.38% | 19.79% | 18.12% | 19.92% | 21.79% | - | 20.00% |
| 6J | 16.86% | 14.01% | 15.42% | 16.55% | 17.89% | 19.27% | 16.67% |

## C. Hitos de Vida (24 Hitos)

| Modo | Media Hitos/jugador | % Llegan a tope 4 Hitos | % Mazo 24 Hitos agotado | % Escaparate vacio (24/24) |
|------|--------------------:|------------------------:|------------------------:|---------------------------:|
| 2J | 2.48 | 28.43% | 0.00% | 0.00% |
| 3J | 2.51 | 27.05% | 0.00% | 0.00% |
| 4J | 2.52 | 27.04% | 0.00% | 0.00% |
| 5J | 2.56 | 28.23% | 0.00% | 0.00% |
| 6J | 2.58 | 28.30% | 5.18% | 0.04% |
| **Global** | **2.54** | **27.85%** | **1.04%** | **0.01%** |

### C.1 Tabla de los 24 Hitos (frecuencia de compra y victoria normalizada al poseerlo)

| Hito | Nivel | Frec. compra (% partidas) | Victoria al poseerlo (x) | Nota |
|------|------:|--------------------------:|-------------------------:|------|
| Perro adoptado | N1 | 51.1% | 1.05x |  |
| Robot aspirador | N1 | 50.0% | 1.20x |  |
| Gimnasio al que sí vas | N1 | 49.6% | 1.05x |  |
| **Teletrabajo 100%** | N1 | 48.8% | 1.11x | Ajustado en v1.3.2 |
| **Gestor de confianza** | N1 | 48.8% | 0.96x | Ajustado en v1.3.2 |
| Vecino que te recoge los paquetes | N1 | 48.6% | 1.10x |  |
| Certificado digital | N1 | 48.1% | 0.95x |  |
| Aprobar las oposiciones | N2 | 47.6% | 1.18x |  |
| Hipoteca a tipo fijo | N2 | 46.2% | 1.12x |  |
| **Negocio propio** | N2 | 45.8% | 0.97x | Ajustado en v1.3.2 |
| Jornada de 4 días | N2 | 45.5% | 1.05x |  |
| **Furgoneta camperizada** | N2 | 43.7% | 1.00x | Ajustado en v1.3.2 |
| Grupo de WhatsApp que sí queda | N1 | 43.1% | 0.99x |  |
| Terapia semanal | N2 | 42.8% | 0.95x |  |
| Fisio en nómina | N2 | 41.4% | 0.95x |  |
| Plan de pensiones privado | N2 | 40.9% | 1.16x |  |
| Voluntariado | N2 | 37.0% | 1.06x |  |
| Huerto urbano | N1 | 36.6% | 1.08x |  |
| **Círculo de amigos sanos** | N1 | 36.3% | 0.92x | Ajustado en v1.3.2 |
| Año en el extranjero | N2 | 35.8% | 1.20x |  |
| Piso en propiedad | N2 | 33.3% | 1.19x |  |
| Hacer la 13-14 | N1 | 32.8% | 0.99x |  |
| Coche familiar | N2 | 31.8% | 1.22x |  |
| Fondo indexado | N1 | 31.0% | 0.98x |  |

## D. Componentes fisicos, jugabilidad y casos limite

### D.1 Pactos simultaneos (cubos fisicos), Punaladas y Rebotes

| Modo | Pactos/partida | % Apunalados | Pacto solitario + nuevo compartido mismo tipo | Max Pactos/jugador (p95 / p99 / max) | Max Pactos mesa (p95 / p99 / max) | Max cadena Abogado | Max cadena Perreria |
|------|---------------:|-------------:|----------------------------------------------:|-------------------------------------:|----------------------------------:|-------------------:|--------------------:|
| 2J | 1.90 | 49.4% | 2231 (11.15%) | 3 / 4 / **5** | 3 / 4 / **6** | 3 | 1 |
| 3J | 2.52 | 45.7% | 2590 (12.95%) | 4 / 4 / **7** | 5 / 6 / **8** | 3 | 1 |
| 4J | 3.47 | 44.8% | 3349 (16.74%) | 4 / 4 / **7** | 6 / 8 / **10** | 3 | 1 |
| 5J | 4.81 | 43.1% | 4683 (23.41%) | 4 / 5 / **8** | 8 / 9 / **12** | 4 | 1 |
| 6J | 5.79 | 43.4% | 5625 (28.13%) | 4 / 5 / **7** | 9 / 10 / **12** | 3 | 1 |

### D.2 Mazo Principal (92 cartas): rebarajados y Fase de Cartas

| Modo | Rebarajados medios | Rebarajados max | Mazo+descarte vacio | 1 Carta | Combo 2 | Combo 3 | Descarte | Pasar |
|------|-------------------:|----------------:|--------------------:|--------:|--------:|--------:|---------:|------:|
| 2J | 0.00 | 0 | 0 | 62.4% | 26.8% | 4.1% | 2.3% | 4.5% |
| 3J | 0.00 | 0 | 0 | 63.4% | 24.3% | 4.1% | 3.6% | 4.6% |
| 4J | 0.00 | 0 | 0 | 63.2% | 24.3% | 4.2% | 3.8% | 4.5% |
| 5J | 0.01 | 1 | 0 | 62.9% | 24.6% | 4.5% | 3.6% | 4.6% |
| 6J | 0.82 | 1 | 0 | 62.4% | 24.5% | 4.5% | 4.2% | 4.4% |

**Top 10 cartas con mayor % de descarte frente a jugadas (deteccion de cartas muertas):**

| Carta | Tipo | Jugadas | Descartadas | % Descarte |
|-------|------|--------:|------------:|-----------:|
| Contagiar el catarro | escudo | 18.150 | 9107 | 33.4% |
| Volverse a casa de los padres | escudo | 19.759 | 9024 | 31.4% |
| Es que justo ese finde trabajo | escudo | 20.891 | 8620 | 29.2% |
| Matrimonio | pacto | 131.692 | 45.800 | 25.8% |
| El príncipe nigeriano | diablillo | 40.819 | 13.996 | 25.5% |
| Viaje de colegas | pacto | 134.565 | 43.881 | 24.6% |
| Startup en el garaje | pacto | 136.507 | 44.283 | 24.5% |
| Ibuprofeno de 600 | escudo | 54.887 | 15.911 | 22.5% |
| Gotera en casa | diablillo | 44.235 | 11.788 | 21.0% |
| Intoxicación en el buffet libre | diablillo | 44.639 | 11.437 | 20.4% |

### D.3 Uso del nuevo Plan B en casillas de intercambio

| Modo | Intercambio principal | Plan B (+1 recurso casilla) | Plan B (robar 1 carta) |
|------|----------------------:|----------------------------:|-----------------------:|
| 2J | 46.0% | 26.0% | 28.1% |
| 3J | 46.0% | 26.2% | 27.8% |
| 4J | 46.3% | 26.1% | 27.6% |
| 5J | 46.6% | 25.6% | 27.8% |
| 6J | 46.8% | 25.4% | 27.8% |
| **Global** | **46.5%** | **25.8%** | **27.8%** |

### D.4 Puntuaciones y empates (validacion de los 3 criterios de desempate)

| Modo | Media 1.o | Media Ultimo | Margen 1.o-2.o | % Empate puntos | 1.o Hitos | 2.o SF | 3.o Rec. normales (D+TL+SM) | Victoria compartida |
|------|----------:|-------------:|---------------:|----------------:|----------:|-------:|----------------------------:|--------------------:|
| 2J | 51.3 | 40.1 | 11.20 | 2.83% | 2.05% | 0.60% | 0.15% | 0.020% (4) |
| 3J | 51.4 | 38.7 | 6.21 | 5.92% | 4.42% | 1.18% | 0.27% | 0.060% (12) |
| 4J | 52.4 | 37.9 | 4.83 | 7.70% | 5.67% | 1.60% | 0.33% | 0.090% (18) |
| 5J | 54.0 | 38.1 | 4.13 | 9.11% | 6.80% | 1.81% | 0.42% | 0.080% (16) |
| 6J | 54.6 | 37.7 | 3.69 | 10.54% | 7.85% | 2.07% | 0.51% | 0.115% (23) |
| **Global** | - | - | - | **7.22%** | **5.36%** | **1.45%** | **0.34%** | **0.073% (73)** |
