import type { CardIcon, CardType, GameData } from './types';

export interface ValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  counts: {
    board: number;
    characters: number;
    secret_dreams: number;
    hitos: number;
    system_events: number;
    deck_definitions: number;
    deck_total_cards: number;
    deck_by_icon: Record<CardIcon, number>;
    deck_by_type: Record<CardType, number>;
  };
}

export function validateGameData(raw: unknown): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const emptyIconCounts: Record<CardIcon, number> = {
    contratos: 0,
    economia: 0,
    vivienda: 0,
    ocio_salud: 0,
    relaciones: 0,
  };
  const emptyTypeCounts: Record<CardType, number> = {
    pacto: 0,
    diablillo: 0,
    escudo: 0,
    bombilla: 0,
  };

  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      errors: ['El archivo JSON no contiene un objeto raíz válido.'],
      warnings,
      counts: {
        board: 0,
        characters: 0,
        secret_dreams: 0,
        hitos: 0,
        system_events: 0,
        deck_definitions: 0,
        deck_total_cards: 0,
        deck_by_icon: emptyIconCounts,
        deck_by_type: emptyTypeCounts,
      },
    };
  }

  const data = raw as Partial<GameData>;

  const board = Array.isArray(data.board) ? data.board : [];
  const characters = Array.isArray(data.characters) ? data.characters : [];
  const dreams = Array.isArray(data.secret_dreams) ? data.secret_dreams : [];
  const hitos = Array.isArray(data.hitos) ? data.hitos : [];
  const events = Array.isArray(data.system_events) ? data.system_events : [];
  const deck = Array.isArray(data.main_deck) ? data.main_deck : [];

  if (!data.meta) errors.push('Falta la sección "meta".');
  if (!data.config) errors.push('Falta la sección "config".');

  if (board.length === 0) errors.push('La sección "board" está vacía.');
  if (characters.length === 0) errors.push('La sección "characters" está vacía.');
  if (dreams.length === 0) errors.push('La sección "secret_dreams" está vacía.');
  if (hitos.length === 0) errors.push('La sección "hitos" está vacía.');
  if (events.length === 0) errors.push('La sección "system_events" está vacía.');
  if (deck.length === 0) errors.push('La sección "main_deck" está vacía.');

  let totalCards = 0;
  const deckByIcon: Record<CardIcon, number> = { ...emptyIconCounts };
  const deckByType: Record<CardType, number> = { ...emptyTypeCounts };
  const cardIds = new Set<string>();

  for (const card of deck) {
    if (cardIds.has(card.id)) {
      errors.push(`ID de carta duplicado en main_deck: "${card.id}".`);
    }
    cardIds.add(card.id);
    const copies = Number(card.copies ?? 0);
    if (copies <= 0) {
      errors.push(`Carta "${card.id}" tiene copies <= 0.`);
    }
    totalCards += copies;
    if (card.icon in deckByIcon) {
      deckByIcon[card.icon] += copies;
    } else {
      errors.push(`Icono desconocido "${String(card.icon)}" en carta "${card.id}".`);
    }
    if (card.type in deckByType) {
      deckByType[card.type] += copies;
    } else {
      errors.push(`Tipo desconocido "${String(card.type)}" en carta "${card.id}".`);
    }
    if (card.variants && card.variants.length !== copies) {
      warnings.push(
        `Carta "${card.id}" tiene ${card.variants.length} variantes pero copies=${copies}.`,
      );
    }
  }

  // Comprobación de conteos de referencia (compatible con v1.0/v1.1 de 16, v1.2 de 20 y v1.3 de 24 hitos)
  if (board.length !== 20) warnings.push(`Tablero tiene ${board.length} casillas (esperadas 20).`);
  if (characters.length !== 10) warnings.push(`Hay ${characters.length} personajes (esperados 10).`);
  if (dreams.length !== 12) warnings.push(`Hay ${dreams.length} sueños secretos (esperados 12).`);
  if (hitos.length !== 16 && hitos.length !== 20 && hitos.length !== 24) {
    warnings.push(`Hay ${hitos.length} hitos (esperados 16 en v1.0/v1.1, 20 en v1.2 o 24 en v1.3).`);
  }
  if (events.length !== 16) warnings.push(`Hay ${events.length} eventos (esperados 16).`);
  if (totalCards !== 92) warnings.push(`El mazo suma ${totalCards} cartas (esperadas 92).`);

  // Validar referencias cruzadas (hitos prohibidos en personajes, pact_id en parásitos, on_buy.no_overflow)
  const hitoIds = new Set(hitos.map((h) => h.id));
  for (const hito of hitos) {
    if (
      hito.on_buy &&
      hito.on_buy.no_overflow !== undefined &&
      typeof hito.on_buy.no_overflow !== 'boolean'
    ) {
      errors.push(`Hito "${hito.id}" tiene on_buy.no_overflow no booleano.`);
    }
  }

  for (const ch of characters) {
    if (ch.weakness?.code === 'banned_hitos' && Array.isArray(ch.weakness.ids)) {
      for (const hid of ch.weakness.ids as string[]) {
        if (!hitoIds.has(hid)) {
          errors.push(`Personaje "${ch.id}" referencia hito inexistente "${hid}".`);
        }
      }
    }
    if (
      ch.advantage?.starting_hand_size !== undefined &&
      (typeof ch.advantage.starting_hand_size !== 'number' || ch.advantage.starting_hand_size < 1)
    ) {
      errors.push(`Personaje "${ch.id}" tiene advantage.starting_hand_size inválido.`);
    }
  }

  for (const card of deck) {
    if (card.effect_code === 'parasite_pact' && card.params && typeof card.params.pact_id === 'string') {
      if (!cardIds.has(card.params.pact_id)) {
        errors.push(`Carta "${card.id}" referencia pact_id inexistente "${card.params.pact_id}".`);
      }
    }
  }

  // Validar sueños secretos (compatibilidad v1.0, v1.1, v1.2 y v1.3.x)
  const validDreamObjectives = new Set([
    'min_hitos',
    'min_hitos_tiered',
    'TL_minus_D_gte_2_and_min_1_hito',
    'TL_minus_D_gte_2_and_min_hitos',
    'min_SF_8_and_min_1_hito',
    'zero_active_pacts',
    'zero_active_pacts_and_min_hitos',
    'min_resources',
    'exact_SF',
    'min_SF',
    'min_hogar_hitos',
    'min_hogar_hitos_tiered',
    'active_pact_tiered',
  ]);
  const dreamIds = new Set<string>();
  for (const dream of dreams) {
    dreamIds.add(dream.id);
    if (!dream.objective || !validDreamObjectives.has(dream.objective.code)) {
      errors.push(
        `Sueño secreto "${dream.id}" tiene código de objetivo desconocido: "${String(dream.objective?.code)}".`,
      );
    }
    if (
      dream.objective?.code === 'min_hitos_tiered' ||
      dream.objective?.code === 'min_hogar_hitos_tiered'
    ) {
      const tiers = dream.objective.tiers;
      if (!Array.isArray(tiers) || tiers.length === 0) {
        errors.push(`Sueño secreto "${dream.id}" (${dream.objective.code}) requiere un arreglo no vacío "tiers".`);
      } else {
        for (const t of tiers) {
          if (typeof t.count !== 'number' || t.count < 1 || typeof t.pts !== 'number' || t.pts < 0) {
            errors.push(`Sueño secreto "${dream.id}" contiene un tramo inválido en "tiers".`);
          }
        }
      }
    }
    if (
      dream.min_players !== undefined &&
      (typeof dream.min_players !== 'number' || dream.min_players < 2)
    ) {
      errors.push(`Sueño secreto "${dream.id}" tiene min_players inválido.`);
    }
    if (
      dream.multipliers?.lowest_normal !== undefined &&
      (typeof dream.multipliers.lowest_normal !== 'number' || dream.multipliers.lowest_normal <= 0)
    ) {
      errors.push(`Sueño secreto "${dream.id}" tiene lowest_normal inválido.`);
    }
    if (
      dream.multipliers?.SF !== undefined &&
      (typeof dream.multipliers.SF !== 'number' || dream.multipliers.SF <= 0)
    ) {
      errors.push(`Sueño secreto "${dream.id}" tiene multiplicador SF inválido.`);
    }
  }

  // Validar campos opcionales de config introducidos en v1.2
  if (data.config) {
    const cfg = data.config;
    if (
      cfg.rotate_starting_player_min_players !== undefined &&
      (typeof cfg.rotate_starting_player_min_players !== 'number' ||
        cfg.rotate_starting_player_min_players < 2)
    ) {
      errors.push('config.rotate_starting_player_min_players debe ser un número >= 2.');
    }
    if (
      cfg.dream_draft_draw !== undefined &&
      (typeof cfg.dream_draft_draw !== 'number' || cfg.dream_draft_draw < 1)
    ) {
      errors.push('config.dream_draft_draw debe ser un número >= 1.');
    }
    if (cfg.two_player_removed_dreams !== undefined) {
      if (!Array.isArray(cfg.two_player_removed_dreams)) {
        errors.push('config.two_player_removed_dreams debe ser un arreglo de IDs.');
      } else {
        for (const did of cfg.two_player_removed_dreams) {
          if (!dreamIds.has(did)) {
            errors.push(`config.two_player_removed_dreams referencia sueño inexistente "${did}".`);
          }
        }
      }
    }
    if (
      cfg.max_hitos_per_player !== undefined &&
      (typeof cfg.max_hitos_per_player !== 'number' || cfg.max_hitos_per_player < 1)
    ) {
      errors.push('config.max_hitos_per_player debe ser un número >= 1.');
    }
    if (
      cfg.max_hitos_per_market_visit !== undefined &&
      (typeof cfg.max_hitos_per_market_visit !== 'number' || cfg.max_hitos_per_market_visit < 1)
    ) {
      errors.push('config.max_hitos_per_market_visit debe ser un número >= 1.');
    }
  }

  // Validar índices consecutivos del tablero
  for (let i = 0; i < board.length; i++) {
    if (board[i].index !== i) {
      errors.push(`Casilla "${board[i].name}" tiene index=${board[i].index}, esperado ${i}.`);
    }
  }

  if (data.meta && characters.length < data.meta.players.max) {
    warnings.push(
      `Hay menos personajes (${characters.length}) que el máximo de jugadores (${data.meta.players.max}).`,
    );
  }
  if (data.meta && dreams.length < data.meta.players.max) {
    warnings.push(
      `Hay menos sueños secretos (${dreams.length}) que el máximo de jugadores (${data.meta.players.max}).`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    counts: {
      board: board.length,
      characters: characters.length,
      secret_dreams: dreams.length,
      hitos: hitos.length,
      system_events: events.length,
      deck_definitions: deck.length,
      deck_total_cards: totalCards,
      deck_by_icon: deckByIcon,
      deck_by_type: deckByType,
    },
  };
}
