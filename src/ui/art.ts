import type { CardInstance } from '../engine/types';

function getBaseUrl(): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  return base.endsWith('/') ? base : `${base}/`;
}

export function getCardArtUrl(id: string): string {
  return `${getBaseUrl()}art/webp/${id}.webp`;
}

export function getMainDeckCardArtUrl(card: CardInstance): string {
  if (card.def.id === 'abogado_picapleitos') {
    const v = card.displayName ?? '';
    if (v.toLowerCase().includes('letra')) return getCardArtUrl('abogado_picapleitos_letra');
    if (v.toLowerCase().includes('cuñado') || v.toLowerCase().includes('cunado')) {
      return getCardArtUrl('abogado_picapleitos_cunado');
    }
    return getCardArtUrl('abogado_picapleitos');
  }
  return getCardArtUrl(card.def.id);
}

export function getBoardSpaceArtUrl(spaceNumber: number): string {
  return `${getBaseUrl()}art/webp/board/casilla_${spaceNumber}.webp`;
}

export function getBoardCenterArtUrl(): string {
  return `${getBaseUrl()}art/webp/board/centro.webp`;
}

export const POSITIVE_SYSTEM_EVENT_IDS = new Set([
  'apagon_redes',
  'puente_mayo',
  'devolucion_hacienda',
  'black_friday',
]);

export const BOARD_SPACE_FLAVORS: Record<string, string> = {
  'Mercado de Hitos': '«Venga, que esto ya parece vida de adulto.»',
  'Horas extra': '«Te las compensamos con pizza tibia en la oficina.»',
  'Comida a domicilio': '«Quince euros por no fregar una sartén.»',
  'Entrenador personal': '«Pagar a alguien para que te grite mientras sufres.»',
  'Retiro espiritual': '«Tres días en silencio rezando para que no haya mosquitos.»',
  'Hacienda': '«Somos todos, pero hoy te toca pasar por caja a ti.»',
  'Trabajo tóxico bien pagado': '«El sueldo entra puntual; las ganas de vivir, no tanto.»',
  'Procrastinar en el sofá': '«Solo cinco minutos más y recojo la cocina.»',
  'Partido de pádel': '«O te sientes deportista de élite o vuelves en muletas.»',
  'Sesión de spa': '«Burbujas calientes para olvidar los correos del lunes.»',
  'Crisis de los 40': '«¿Cambio de vida, moto nueva o flequillo?»',
  'Turno de noche': '«Cobra bien, pero ya no sabes qué día de la semana es.»',
  'Escapada improvisada': '«Mochila al coche y que sea lo que el tráfico quiera.»',
  'Salir a correr': '«Diez minutos de gloria y tres días con agujetas.»',
  'Siesta de 3 horas': '«Te despiertas en pijama sin saber en qué siglo vives.»',
  'Lotería de Navidad': '«Lo importante es la salud, pero un pellizco no estorba.»',
  'Chanchullo freelance': '«Sin contrato, sin factura y con fe en la humanidad.»',
  'Trasnochar de series': '«Un capítulo más y a dormir. Spoiler: son las tres.»',
  'Dieta estricta': '«Pechuga a la plancha mirando con odio a los hidratos.»',
  'Cena con exceso de vino': '«Arreglando el país entre risas y copas de más.»',
};
