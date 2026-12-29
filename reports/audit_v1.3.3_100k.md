# Auditoria Estadistica Masiva — Perfect Life v1.3.3

- **Partidas totales simuladas:** 100.000 (20.000 por modo: 2J, 3J, 4J, 5J y 6J)
- **Asientos totales analizados:** 400.000
- **Tiempo total de ejecucion:** 45.0s
- **Fuente de datos:** `public/perfect_life_v1.3.3.json`

## A. Picos de recursos (validacion del tarjeton fisico 0-25) y Salud Fisica

### A.1 Picos maximos alcanzados en cualquier momento de la partida (global y por modo)

| Modo | Recurso | Media pico | p95 | p99 | p99.9 | Max abs | >15 | >20 | >25 | >30 |
|------|---------|-----------:|----:|----:|------:|--------:|----:|----:|----:|----:|
| **Global** | **Dinero** | 7.42 | 15 | 20 | 25 | 37 | 4.81% | 0.82% | 0.10% | 0.01% |
| **Global** | **Tiempo Libre** | 7.92 | 16 | 20 | 26 | 34 | 5.83% | 0.97% | 0.11% | 0.01% |
| **Global** | **Salud Mental** | 7.30 | 15 | 20 | 25 | 39 | 4.65% | 0.70% | 0.07% | 0.01% |
| 2J | Dinero | 7.77 | 16 | 21 | 27 | 35 | 6.37% | 1.34% | 0.19% | 0.02% |
| 2J | Tiempo Libre | 7.76 | 16 | 21 | 26 | 31 | 6.63% | 1.34% | 0.13% | 0.01% |
| 2J | Salud Mental | 7.46 | 16 | 20 | 25 | 32 | 5.40% | 0.80% | 0.08% | 0.01% |
| 3J | Dinero | 7.30 | 15 | 21 | 27 | 37 | 4.98% | 1.01% | 0.16% | 0.02% |
| 3J | Tiempo Libre | 7.79 | 16 | 20 | 26 | 33 | 5.52% | 0.96% | 0.13% | 0.01% |
| 3J | Salud Mental | 7.10 | 15 | 20 | 25 | 39 | 4.63% | 0.74% | 0.07% | 0.00% |
| 4J | Dinero | 7.25 | 15 | 20 | 25 | 32 | 4.43% | 0.76% | 0.10% | 0.00% |
| 4J | Tiempo Libre | 7.85 | 16 | 20 | 26 | 33 | 5.31% | 0.84% | 0.11% | 0.00% |
| 4J | Salud Mental | 7.12 | 15 | 19 | 25 | 31 | 4.24% | 0.63% | 0.07% | 0.00% |
| 5J | Dinero | 7.45 | 15 | 20 | 25 | 32 | 4.74% | 0.74% | 0.07% | 0.00% |
| 5J | Tiempo Libre | 7.99 | 16 | 21 | 26 | 32 | 5.98% | 1.02% | 0.13% | 0.01% |
| 5J | Salud Mental | 7.38 | 15 | 20 | 25 | 33 | 4.71% | 0.70% | 0.07% | 0.01% |
| 6J | Dinero | 7.44 | 15 | 19 | 24 | 31 | 4.52% | 0.66% | 0.05% | 0.00% |
| 6J | Tiempo Libre | 8.02 | 16 | 20 | 25 | 34 | 5.95% | 0.91% | 0.09% | 0.01% |
| 6J | Salud Mental | 7.40 | 15 | 20 | 24 | 36 | 4.63% | 0.69% | 0.06% | 0.01% |

### A.2 Salud Fisica y desborde 1:1 en tope 10 SF

| Modo | SF media final | % Penalizados (<8 o <7 Perro) | % Jugadores con desborde 10 SF | Desbordes/partida (media) |
|------|---------------:|------------------------------:|-------------------------------:|--------------------------:|
| 2J | 7.64 | 36.50% | 57.60% | 2.02 |
| 3J | 7.74 | 34.06% | 59.96% | 3.14 |
| 4J | 7.75 | 33.88% | 59.89% | 4.20 |
| 5J | 7.77 | 33.32% | 59.77% | 5.23 |
| 6J | 7.79 | 32.84% | 60.14% | 6.31 |
| **Global** | **7.75** | **33.72%** | **59.72%** | **4.18** |

## B. Balance global (tasa de victoria normalizada: equilibrio = 1.00x)

### B.1 Los 10 Personajes (multiplicador de victoria respecto al esperado `1/N`)

| Personaje | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | Ptos medios |
|-----------|-----------:|-------:|-------:|-------:|-------:|-------:|------------:|
| La Influencer | **1.07x** | 1.05x | 1.06x | 1.08x | 1.09x | 1.10x | 46.7 |
| El Coach de LinkedIn | **1.06x** | 1.11x | 1.06x | 1.05x | 1.05x | 1.06x | 46.9 |
| La Fiestera | **1.04x** | 0.96x | 1.06x | 1.06x | 1.07x | 1.05x | 46.0 |
| El Montañero | **1.04x** | 1.00x | 1.00x | 1.04x | 1.07x | 1.09x | 46.4 |
| El Criptobro | **1.02x** | 1.01x | 1.01x | 1.05x | 1.02x | 1.03x | 46.3 |
| La Perroflauta | **1.00x** | 0.99x | 1.04x | 1.01x | 1.00x | 0.99x | 46.0 |
| El Amigo Rata | **0.99x** | 1.00x | 1.00x | 0.98x | 0.98x | 1.00x | 45.7 |
| El Tradicional | **0.98x** | 0.97x | 0.98x | 1.00x | 0.99x | 0.95x | 45.6 |
| La Funcionaria | **0.90x** | 0.95x | 0.89x | 0.88x | 0.90x | 0.86x | 45.7 |
| La Hippie | **0.89x** | 0.97x | 0.91x | 0.86x | 0.83x | 0.89x | 45.4 |

### B.2 Los 12 Suenos Secretos (victoria normalizada, % eleccion en draft y % objetivo)

| Sueno Secreto | Global (x) | 2J (x) | 3J (x) | 4J (x) | 5J (x) | 6J (x) | % Elegido draft | % Objetivo |
|---------------|-----------:|-------:|-------:|-------:|-------:|-------:|----------------:|-----------:|
| Que me quiten lo bailao | **1.14x** | 1.08x | 1.08x | 1.15x | 1.18x | 1.21x | 70.3% | 74.3% |
| Paz Interior | **1.05x** | 1.00x | 1.02x | 1.04x | 1.11x | 1.08x | 48.3% | 65.0% |
| Millonario en Terapia | **1.03x** | 0.99x | 1.04x | 1.02x | 1.05x | 1.04x | 60.0% | 76.8% |
| Nómada Digital | **1.02x** | 1.00x | 1.00x | 1.01x | 1.04x | 1.06x | 66.1% | 78.2% |
| Coleccionista de Logros | **1.01x** | 1.02x | 1.03x | 1.09x | 0.99x | 0.92x | 36.4% | 81.0% |
| Señor/a de su Casa | **1.00x** | 1.02x | 0.98x | 1.00x | 0.98x | 1.00x | 40.8% | 81.9% |
| Bohemio | **1.00x** | 1.03x | 1.03x | 1.00x | 0.96x | 0.96x | 51.3% | 81.8% |
| Eterna Juventud | **0.97x** | 1.05x | 1.04x | 1.03x | 0.88x | 0.86x | 39.5% | 54.9% |
| El Equilibrista | **0.93x** | 0.84x | 0.84x | 0.92x | 0.99x | 1.08x | 49.8% | 59.3% |
| El Rentista | **0.92x** | 0.95x | 0.93x | 0.88x | 0.93x | 0.89x | 43.4% | 69.4% |
| Alma Libre | **0.92x** | N/A | 1.01x | 0.92x | 0.85x | 0.83x | 66.9% | 88.2% |
| Compartir es vivir | **0.87x** | N/A | 0.92x | 0.87x | 0.88x | 0.83x | 26.5% | 83.7% |

### B.3 Pares Personaje x Sueno Secreto (con draft activo, muestra >= 500 partidas)

- **Rango total de pares validos (110 pares con n >= 500):** minimo **0.68x** a maximo **1.36x**

**Top 10 pares (mayor tasa de victoria normalizada):**

| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |
|---|-----------|---------------|-------------:|---------:|
| 1 | La Fiestera | Que me quiten lo bailao | **1.36x** | 6496 |
| 2 | El Coach de LinkedIn | Que me quiten lo bailao | **1.24x** | 4355 |
| 3 | La Influencer | Nómada Digital | **1.18x** | 3694 |
| 4 | La Fiestera | Alma Libre | **1.18x** | 5649 |
| 5 | La Influencer | Señor/a de su Casa | **1.17x** | 5512 |
| 6 | El Coach de LinkedIn | Coleccionista de Logros | **1.17x** | 638 |
| 7 | El Criptobro | Millonario en Terapia | **1.16x** | 5816 |
| 8 | El Tradicional | Señor/a de su Casa | **1.15x** | 6718 |
| 9 | La Influencer | El Rentista | **1.15x** | 6206 |
| 10 | La Perroflauta | Paz Interior | **1.15x** | 5425 |

**Bottom 10 pares (menor tasa de victoria normalizada):**

| # | Personaje | Sueno Secreto | Victoria (x) | Partidas |
|---|-----------|---------------|-------------:|---------:|
| 1 | La Fiestera | El Rentista | **0.68x** | 3068 |
| 2 | La Perroflauta | Señor/a de su Casa | **0.69x** | 1183 |
| 3 | La Hippie | El Equilibrista | **0.70x** | 1300 |
| 4 | La Funcionaria | El Rentista | **0.70x** | 1309 |
| 5 | La Funcionaria | Alma Libre | **0.73x** | 4089 |
| 6 | El Montañero | Señor/a de su Casa | **0.74x** | 1231 |
| 7 | La Hippie | Alma Libre | **0.75x** | 5350 |
| 8 | La Hippie | Compartir es vivir | **0.75x** | 2167 |
| 9 | La Fiestera | Señor/a de su Casa | **0.77x** | 1839 |
| 10 | La Funcionaria | Compartir es vivir | **0.77x** | 2201 |

### B.4 Sesgo de asiento (Jugador Inicial)

| Modo | J1 | J2 | J3 | J4 | J5 | J6 | Esperado |
|------|---:|---:|---:|---:|---:|---:|---------:|
| 2J | 51.54% | 48.45% | - | - | - | - | 50.00% |
| 3J | 31.55% | 32.81% | 35.64% | - | - | - | 33.33% |
| 4J | 24.00% | 25.29% | 25.41% | 25.30% | - | - | 25.00% |
| 5J | 20.39% | 19.90% | 17.91% | 19.96% | 21.83% | - | 20.00% |
| 6J | 16.84% | 13.94% | 15.54% | 16.49% | 17.89% | 19.30% | 16.67% |

## C. Hitos de Vida (24 Hitos)

| Modo | Media Hitos/jugador | % Llegan a tope 4 Hitos | % Mazo 24 Hitos agotado | % Escaparate vacio (24/24) |
|------|--------------------:|------------------------:|------------------------:|---------------------------:|
| 2J | 2.48 | 28.33% | 0.00% | 0.00% |
| 3J | 2.50 | 27.08% | 0.00% | 0.00% |
| 4J | 2.52 | 27.17% | 0.00% | 0.00% |
| 5J | 2.56 | 28.34% | 0.00% | 0.00% |
| 6J | 2.58 | 28.47% | 5.23% | 0.03% |
| **Global** | **2.54** | **27.96%** | **1.05%** | **0.01%** |

### C.1 Tabla de los 24 Hitos (frecuencia de compra y victoria normalizada al poseerlo)

| Hito | Nivel | Frec. compra (% partidas) | Victoria al poseerlo (x) | Nota |
|------|------:|--------------------------:|-------------------------:|------|
| Perro adoptado | N1 | 51.1% | 1.04x |  |
| Robot aspirador | N1 | 50.0% | 1.18x |  |
| Gimnasio al que sí vas | N1 | 49.6% | 1.04x |  |
| **Teletrabajo 100%** | N1 | 48.8% | 1.08x | Ajustado en v1.3.2 |
| **Gestor de confianza** | N1 | 48.8% | 0.96x | Ajustado en v1.3.2 |
| Vecino que te recoge los paquetes | N1 | 48.6% | 1.08x |  |
| Certificado digital | N1 | 48.1% | 0.97x |  |
| Aprobar las oposiciones | N2 | 47.7% | 1.17x |  |
| Hipoteca a tipo fijo | N2 | 46.2% | 1.11x |  |
| **Negocio propio** | N2 | 45.8% | 0.97x | Ajustado en v1.3.2 |
| Jornada de 4 días | N2 | 45.5% | 1.03x |  |
| **Furgoneta camperizada** | N2 | 43.8% | 0.99x | Ajustado en v1.3.2 |
| Grupo de WhatsApp que sí queda | N1 | 43.1% | 0.98x |  |
| Terapia semanal | N2 | 42.9% | 0.98x |  |
| Fisio en nómina | N2 | 41.5% | 0.94x |  |
| Plan de pensiones privado | N2 | 40.9% | 1.13x |  |
| Voluntariado | N2 | 36.9% | 1.05x |  |
| Huerto urbano | N1 | 36.6% | 1.07x |  |
| **Círculo de amigos sanos** | N1 | 36.3% | 0.93x | Ajustado en v1.3.2 |
| Año en el extranjero | N2 | 35.8% | 1.20x |  |
| Piso en propiedad | N2 | 33.4% | 1.17x |  |
| Hacer la 13-14 | N1 | 32.7% | 0.97x |  |
| Coche familiar | N2 | 31.8% | 1.22x |  |
| Fondo indexado | N1 | 30.9% | 0.96x |  |

## D. Componentes fisicos, jugabilidad y casos limite

### D.1 Pactos simultaneos (cubos fisicos), Punaladas y Rebotes

| Modo | Pactos/partida | % Apunalados | Pacto solitario + nuevo compartido mismo tipo | Max Pactos/jugador (p95 / p99 / max) | Max Pactos mesa (p95 / p99 / max) | Max cadena Abogado | Max cadena Perreria |
|------|---------------:|-------------:|----------------------------------------------:|-------------------------------------:|----------------------------------:|-------------------:|--------------------:|
| 2J | 1.89 | 49.4% | 2230 (11.15%) | 3 / 4 / **5** | 3 / 4 / **6** | 3 | 1 |
| 3J | 2.56 | 45.6% | 2638 (13.19%) | 4 / 4 / **7** | 5 / 6 / **8** | 3 | 1 |
| 4J | 3.54 | 44.7% | 3438 (17.19%) | 4 / 4 / **7** | 7 / 8 / **10** | 3 | 1 |
| 5J | 4.94 | 42.8% | 4850 (24.25%) | 4 / 5 / **8** | 8 / 9 / **12** | 3 | 1 |
| 6J | 5.98 | 43.1% | 5915 (29.58%) | 4 / 5 / **7** | 9 / 10 / **12** | 3 | 1 |

### D.2 Mazo Principal (92 cartas): rebarajados y Fase de Cartas

| Modo | Rebarajados medios | Rebarajados max | Mazo+descarte vacio | 1 Carta | Combo 2 | Combo 3 | Descarte | Pasar |
|------|-------------------:|----------------:|--------------------:|--------:|--------:|--------:|---------:|------:|
| 2J | 0.00 | 0 | 0 | 62.4% | 26.8% | 4.1% | 2.2% | 4.5% |
| 3J | 0.00 | 0 | 0 | 63.3% | 24.4% | 4.1% | 3.5% | 4.6% |
| 4J | 0.00 | 0 | 0 | 63.2% | 24.3% | 4.2% | 3.7% | 4.5% |
| 5J | 0.01 | 1 | 0 | 62.8% | 24.6% | 4.5% | 3.5% | 4.6% |
| 6J | 0.82 | 1 | 0 | 62.4% | 24.6% | 4.6% | 4.1% | 4.4% |

**Top 10 cartas con mayor % de descarte frente a jugadas (deteccion de cartas muertas):**

| Carta | Tipo | Jugadas | Descartadas | % Descarte |
|-------|------|--------:|------------:|-----------:|
| Contagiar el catarro | escudo | 18.131 | 9125 | 33.5% |
| Volverse a casa de los padres | escudo | 19.726 | 9039 | 31.4% |
| Es que justo ese finde trabajo | escudo | 20.880 | 8615 | 29.2% |
| El príncipe nigeriano | diablillo | 40.774 | 14.029 | 25.6% |
| Matrimonio | pacto | 134.872 | 43.899 | 24.6% |
| Viaje de colegas | pacto | 137.459 | 42.076 | 23.4% |
| Startup en el garaje | pacto | 139.469 | 42.341 | 23.3% |
| Ibuprofeno de 600 | escudo | 54.864 | 15.926 | 22.5% |
| Gotera en casa | diablillo | 44.141 | 11.844 | 21.2% |
| Intoxicación en el buffet libre | diablillo | 44.539 | 11.458 | 20.5% |

### D.3 Uso del nuevo Plan B en casillas de intercambio

| Modo | Intercambio principal | Plan B (+1 recurso casilla) | Plan B (robar 1 carta) |
|------|----------------------:|----------------------------:|-----------------------:|
| 2J | 45.8% | 26.1% | 28.1% |
| 3J | 46.0% | 26.2% | 27.7% |
| 4J | 46.3% | 26.1% | 27.6% |
| 5J | 46.6% | 25.6% | 27.7% |
| 6J | 46.9% | 25.4% | 27.7% |
| **Global** | **46.5%** | **25.8%** | **27.7%** |

### D.4 Puntuaciones y empates (validacion de los 3 criterios de desempate)

| Modo | Media 1.o | Media Ultimo | Margen 1.o-2.o | % Empate puntos | 1.o Hitos | 2.o SF | 3.o Rec. normales (D+TL+SM) | Victoria compartida |
|------|----------:|-------------:|---------------:|----------------:|----------:|-------:|----------------------------:|--------------------:|
| 2J | 51.4 | 40.1 | 11.22 | 2.76% | 2.02% | 0.58% | 0.14% | 0.015% (3) |
| 3J | 51.3 | 38.7 | 6.18 | 5.96% | 4.38% | 1.26% | 0.26% | 0.060% (12) |
| 4J | 52.4 | 38.0 | 4.79 | 7.71% | 5.59% | 1.65% | 0.40% | 0.070% (14) |
| 5J | 54.2 | 38.3 | 4.09 | 9.18% | 6.98% | 1.68% | 0.45% | 0.075% (15) |
| 6J | 54.8 | 37.8 | 3.66 | 10.67% | 7.88% | 2.16% | 0.52% | 0.115% (23) |
| **Global** | - | - | - | **7.26%** | **5.37%** | **1.46%** | **0.35%** | **0.067% (67)** |
