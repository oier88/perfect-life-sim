import type {
  CardInstance,
  GameState,
  NormalResourceKey,
  PactInstance,
  PartialResources,
  PlayerState,
  ResourceChangeSnapshot,
} from './types';
import type { SeededRNG } from './prng';
import type { AuditLogger } from './logger';
import { cloneResources } from './logger';
import {
  applyResourceDelta,
  discardCardFromHand,
  drawCards,
  gainResource,
  getHitoPassiveValue,
  hasHitoPassive,
  loseResource,
  recordCardStat,
} from './resources';
import {
  resolvePerreriaReactionStack,
  resolvePrimoLejanoReactions,
} from './reactions';
import type { ReactionContext } from './reactions';
import {
  chooseBestAttackTarget,
  chooseCardPhaseAction,
  chooseOverflowResources,
  choosePactAssignment,
  doesPartnerAcceptPact,
  getResourceWeights,
  lookupDiceRange,
  sortCardsByRetentionValue,
} from './bot';
import { resolveHitosMarket, roll1d6WithReroll } from './board';

/**
 * Ejecuta Fase 2.2 (Fase de Cartas): elige UNA opción entre:
 * - Jugar 1 carta
 * - Jugar Combo de 2 o 3 cartas del mismo icono
 * - Descartar 2 cartas (o 1 con Teletrabajo 100%) para robar 1
 * - Pasar (con penalización -1 SM para El Coach de LinkedIn)
 */
export function resolveCardPhase(
  state: GameState,
  player: PlayerState,
  rng: SeededRNG,
  logger: AuditLogger,
  reactionCtx: ReactionContext,
): void {
  // Bucle de seguridad por si un Pacto es rechazado (el jugador no pierde su turno y puede volver a elegir)
  const rejectedPactUids = new Set<string>();

  for (let attempt = 0; attempt < 4; attempt++) {
    const action = chooseCardPhaseAction(state, player);

    if (action.kind === 'pass') {
      if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.cardPhaseActions.pass += 1;
      if (player.character.weakness.code === 'pass_card_phase_penalty') {
        const before = cloneResources(player.resources);
        const lossSM = Number((player.character.weakness.loss as PartialResources | undefined)?.SM ?? 1);
        loseResource(player, 'SM', lossSM);
        logger.log(
          state.round,
          state.currentAge,
          'turn_cards',
          player,
          'Pasar (El Coach de LinkedIn)',
          `${player.label} pasa la Fase de Cartas y pierde ${lossSM} SM por su debilidad.`,
          logger.snapshotSingle(player, before),
        );
      } else {
        logger.log(
          state.round,
          state.currentAge,
          'turn_cards',
          player,
          'Pasar',
          `${player.label} pasa la Fase de Cartas para conservar su mano.`,
        );
      }
      return;
    }

    if (action.kind === 'discard_draw') {
      if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.cardPhaseActions.discard += 1;
      const names = action.cards.map((c) => c.displayName).join(', ');
      for (const c of action.cards) {
        discardCardFromHand(state, player, c.uid);
        recordCardStat(state, c.defId, 'discarded2to1');
      }
      const drawn = drawCards(state, player, 1, rng, logger, 'turn_cards');
      logger.log(
        state.round,
        state.currentAge,
        'turn_cards',
        player,
        action.cards.length === 1 ? 'Descarte 1:1 (Teletrabajo)' : 'Descarte 2:1',
        `${player.label} descarta [${names}] y roba ${drawn} carta.`,
      );
      return;
    }

    if (action.kind === 'play_single') {
      if (action.card.def.type === 'pacto' && rejectedPactUids.has(action.card.uid)) {
        if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.cardPhaseActions.pass += 1;
        // Evitar reintentar el mismo pacto rechazado
        logger.log(
          state.round,
          state.currentAge,
          'turn_cards',
          player,
          'Pasar',
          `${player.label} conserva su mano tras el rechazo del pacto.`,
        );
        return;
      }
      const outcome = playSingleCard(state, player, action.card, rng, logger, reactionCtx);
      if (outcome === 'pact_rejected') {
        rejectedPactUids.add(action.card.uid);
        continue;
      }
      if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.cardPhaseActions.single += 1;
      return;
    }

    if (action.kind === 'play_combo') {
      const requestedSize = action.cards.length;
      const icon = action.cards[0].def.icon;

      logger.log(
        state.round,
        state.currentAge,
        'turn_cards',
        player,
        `Combo de ${requestedSize} (${icon})`,
        `${player.label} intenta Combo de ${requestedSize} [${icon}]: ${action.cards.map((c) => c.displayName).join(' + ')}.`,
      );

      // Resolver cada carta del combo en orden (priorizando ganancias antes que compras/descartes)
      // Si se rechaza un Pacto no cuenta como carta jugada; si un rival anula una carta con Escudo sí cuenta.
      const ordered = [...action.cards].sort((a, b) => comboPlayPriority(a) - comboPlayPriority(b));
      let playedCount = 0;
      for (const card of ordered) {
        if (!player.hand.some((c) => c.uid === card.uid)) continue;
        const outcome = playSingleCard(state, player, card, rng, logger, reactionCtx);
        if (outcome === 'resolved') {
          playedCount += 1;
        }
      }

      if (playedCount < 2) {
        if (playedCount === 1 && state.metrics.deepTelemetry) {
          state.metrics.deepTelemetry.cardPhaseActions.single += 1;
        }
        return;
      }

      if (playedCount === 2) {
        state.metrics.combos2 += 1;
        if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.cardPhaseActions.combo2 += 1;
      } else if (playedCount === 3) {
        state.metrics.combos3 += 1;
        if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.cardPhaseActions.combo3 += 1;
      }

      // Bonus de robo de combo (se cobra aunque un rival anule una de las cartas con un Escudo)
      const hasAno = hasHitoPassive(player, 'combo_draw_upgrade');
      let bonusDraw = 0;
      if (playedCount === 3) {
        bonusDraw = hasAno ? 2 : state.data.config.combo_rules.size_3_draw_bonus;
      } else if (playedCount === 2 && hasAno) {
        bonusDraw = 1;
      }

      if (bonusDraw > 0) {
        const drawn = drawCards(state, player, bonusDraw, rng, logger, 'turn_cards');
        logger.log(
          state.round,
          state.currentAge,
          'turn_cards',
          player,
          'Bonus de robo por Combo',
          `${player.label} roba ${drawn} carta(s) extra por Combo de ${playedCount}${hasAno ? ' (Año en el extranjero)' : ''}.`,
        );
      }

      // Pasiva Negocio propio (sin socios): +1 D adicional en Combo de Economía
      if (icon === 'economia' && hasHitoPassive(player, 'on_economy_combo_gain_D')) {
        const before = cloneResources(player.resources);
        const bonusD = getHitoPassiveValue(player, 'on_economy_combo_gain_D', 'value') || 1;
        gainResource(state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
        logger.log(
          state.round,
          state.currentAge,
          'turn_cards',
          player,
          'Negocio propio (Combo Economía)',
          `${player.label} gana +${bonusD} D adicional por Combo de Economía.`,
          logger.snapshotSingle(player, before),
        );
      }

      // Pasiva Jornada de 4 días: +1 TL adicional en Combo de Ocio y Salud
      if (icon === 'ocio_salud' && hasHitoPassive(player, 'on_ocio_combo_gain_TL')) {
        const before = cloneResources(player.resources);
        const bonusTL = getHitoPassiveValue(player, 'on_ocio_combo_gain_TL', 'value') || 1;
        gainResource(state, player, 'TL', bonusTL, { chooseOverflow: chooseOverflowResources });
        logger.log(
          state.round,
          state.currentAge,
          'turn_cards',
          player,
          'Jornada de 4 días (Combo Ocio y Salud)',
          `${player.label} gana +${bonusTL} TL adicional por Combo de Ocio y Salud.`,
          logger.snapshotSingle(player, before),
        );
      }

      return;
    }
  }
}

function comboPlayPriority(card: CardInstance): number {
  if (card.def.effect_code === 'gain') return 1;
  if (card.def.effect_code === 'parasite_pact' || card.def.effect_code === 'parasite_matrimonio') return 2;
  if (card.def.effect_code === 'dice_1d6') return 3;
  if (card.def.effect_code === 'remote_market_buy_or_1_D') return 5;
  if (card.def.effect_code === 'discard_1_for_2_D_else_1_D') return 6;
  return 4;
}

/**
 * Resuelve una carta jugada en el turno del jugador activo.
 */
export function playSingleCard(
  state: GameState,
  player: PlayerState,
  card: CardInstance,
  rng: SeededRNG,
  logger: AuditLogger,
  reactionCtx: ReactionContext,
): 'resolved' | 'pact_rejected' {
  const def = card.def;

  // Caso especial: Pacto (si el socio rechaza, la carta NO se descarta)
  if (def.type === 'pacto') {
    const plan = choosePactAssignment(state, player, card);
    if (!plan) return 'pact_rejected';
    const incomeRes = def.params!.income_resource as NormalResourceKey;
    const accepted = doesPartnerAcceptPact(state, plan, incomeRes);

    if (!accepted) {
      const before = cloneResources(player.resources);
      if (player.character.weakness.code === 'on_perreria_or_pact_rejected') {
        loseResource(player, 'SM', 1);
      }
      logger.log(
        state.round,
        state.currentAge,
        'turn_cards',
        player,
        'Pacto rechazado',
        `${plan.partner.label} rechaza "${card.displayName}" propuesto por ${player.label}. ${player.label} conserva la carta y su turno.`,
        logger.snapshotSingle(player, before),
      );
      return 'pact_rejected';
    }

    // Pacto aceptado: retirar carta de la mano y pagar ambos costes
    discardCardFromHand(state, player, card.uid);
    recordCardStat(state, card.defId, 'played');
    const beforeP = cloneResources(player.resources);
    const beforePartner = cloneResources(plan.partner.resources);

    loseResource(player, plan.proposerResource, 1);
    if (plan.proposerExtraTax) loseResource(player, plan.proposerExtraTax, 1);

    loseResource(plan.partner, plan.partnerResource, 1);
    if (plan.partnerExtraTax) loseResource(plan.partner, plan.partnerExtraTax, 1);

    if (plan.upgradePact) {
      plan.upgradePact.level = 2;
      state.metrics.pactsUpgradedLvl2 += 1;
    } else {
      const dt = state.metrics.deepTelemetry;
      if (dt) {
        const hasSoloSameType = state.pacts.some(
          (p) =>
            p.cardId === def.id &&
            p.members.length === 1 &&
            (p.members[0] === player.id || p.members[0] === plan.partner.id),
        );
        if (hasSoloSameType) {
          dt.soloPactThenNewSharedSameType += 1;
        }
      }
      state.nextPactSeq += 1;
      const newPact: PactInstance = {
        uid: `pact_${state.nextPactSeq}`,
        cardId: def.id,
        name: def.name,
        incomeResource: incomeRes,
        lvl1: Number(def.params?.lvl1 ?? 1),
        lvl2: Number(def.params?.lvl2 ?? 2),
        level: 1,
        members: [player.id, plan.partner.id],
        blockedNextRound: [],
      };
      state.pacts.push(newPact);
      state.metrics.pactsCreated += 1;
      if (dt) {
        if (state.pacts.length > dt.maxSimultaneousPactsTable) {
          dt.maxSimultaneousPactsTable = state.pacts.length;
        }
        for (const pid of [player.id, plan.partner.id]) {
          const count = state.pacts.filter((p) => p.members.includes(pid)).length;
          if (count > dt.maxSimultaneousPactsPerPlayer[pid]) {
            dt.maxSimultaneousPactsPerPlayer[pid] = count;
          }
        }
      }
    }

    const changes: ResourceChangeSnapshot[] = [
      ...logger.snapshotSingle(player, beforeP),
      ...logger.snapshotSingle(plan.partner, beforePartner),
    ];
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      plan.upgradePact ? 'Pacto subido a Nivel 2' : 'Pacto creado (Nivel 1)',
      `${player.label} y ${plan.partner.label} firman "${card.displayName}" (${plan.upgradePact ? 'Nivel 2' : 'Nivel 1'}, renta ${incomeRes}).`,
      changes,
    );
    // Disparar pasivas por jugar carta de Contratos (ej. Certificado digital)
    triggerOnPlayPassives(state, player, card, logger);
    return 'resolved';
  }

  // Para cualquier otra carta jugable en turno, se retira de la mano al jugarla
  discardCardFromHand(state, player, card.uid);
  recordCardStat(state, card.defId, 'played');

  // Disparadores por jugar carta en turno propio (La Fiestera y Círculo de amigos sanos)
  triggerOnPlayPassives(state, player, card, logger);

  // Plan B de Abogado picapleitos (en Fase 2)
  if (def.effect_code === 'reverse_punalada_or_plan_b_ignore_event_plus_1_D') {
    const before = cloneResources(player.resources);
    player.roundFlags.ignoresCurrentEvent = true;
    gainResource(state, player, 'D', 1, { chooseOverflow: chooseOverflowResources });
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      'Abogado Plan B (Fase 2)',
      `${player.label} juega "${card.displayName}" (Plan B): ignora efectos continuos del Evento esta ronda y gana +1 D.`,
      logger.snapshotSingle(player, before),
    );
    return 'resolved';
  }

  // Puñalada trapera
  if (def.id === 'punalada_trapera') {
    resolvePunaladaTrapera(state, player, card, logger, reactionCtx);
    return 'resolved';
  }

  // Bombillas (Oportunidades)
  if (def.type === 'bombilla') {
    resolveBombillaCard(state, player, card, rng, logger, reactionCtx);
    return 'resolved';
  }

  // Diablillos (Perrerías)
  if (def.type === 'diablillo') {
    resolveDiablilloCard(state, player, card, rng, logger, reactionCtx);
    return 'resolved';
  }

  return 'resolved';
}

function triggerOnPlayPassives(
  state: GameState,
  player: PlayerState,
  card: CardInstance,
  logger: AuditLogger,
): void {
  // La Fiestera: +1 TL al jugar Ocio y Salud o Relaciones (máximo 1 vez por ronda)
  if (
    player.character.advantage.code === 'on_play_ocio_or_relaciones' &&
    !player.roundFlags.fiesteraBonusUsedThisRound &&
    (card.def.icon === 'ocio_salud' || card.def.icon === 'relaciones')
  ) {
    player.roundFlags.fiesteraBonusUsedThisRound = true;
    const before = cloneResources(player.resources);
    gainResource(state, player, 'TL', 1, { chooseOverflow: chooseOverflowResources });
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      'Ventaja (La Fiestera)',
      `${player.label} gana +1 TL extra por jugar carta de ${card.def.icon}.`,
      logger.snapshotSingle(player, before),
    );
  }

  // Círculo de amigos sanos: +1 SM al jugar carta de Relaciones (máximo 1 vez por turno)
  if (
    hasHitoPassive(player, 'on_play_relaciones_gain_SM') &&
    !player.turnFlags.amigosSanosUsedThisTurn &&
    card.def.icon === 'relaciones'
  ) {
    player.turnFlags.amigosSanosUsedThisTurn = true;
    const before = cloneResources(player.resources);
    const bonusSM = getHitoPassiveValue(player, 'on_play_relaciones_gain_SM', 'value') || 1;
    gainResource(state, player, 'SM', bonusSM, { chooseOverflow: chooseOverflowResources });
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      'Hito (Círculo de amigos sanos)',
      `${player.label} gana +${bonusSM} SM extra por jugar carta de Relaciones.`,
      logger.snapshotSingle(player, before),
    );
  }

  // Robot aspirador: +1 TL al jugar carta de Vivienda (máximo 1 vez por turno)
  if (
    hasHitoPassive(player, 'on_play_vivienda_gain_TL') &&
    !player.turnFlags.robotAspiradorUsedThisTurn &&
    card.def.icon === 'vivienda'
  ) {
    player.turnFlags.robotAspiradorUsedThisTurn = true;
    const before = cloneResources(player.resources);
    const bonusTL = getHitoPassiveValue(player, 'on_play_vivienda_gain_TL', 'value') || 1;
    gainResource(state, player, 'TL', bonusTL, { chooseOverflow: chooseOverflowResources });
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      'Hito (Robot aspirador)',
      `${player.label} gana +${bonusTL} TL extra por jugar carta de Vivienda.`,
      logger.snapshotSingle(player, before),
    );
  }

  // Certificado digital: +1 D al jugar carta de Contratos (máximo 1 vez por turno)
  if (
    hasHitoPassive(player, 'on_play_contratos_gain_D') &&
    !player.turnFlags.certificadoDigitalUsedThisTurn &&
    card.def.icon === 'contratos'
  ) {
    player.turnFlags.certificadoDigitalUsedThisTurn = true;
    const before = cloneResources(player.resources);
    const bonusD = getHitoPassiveValue(player, 'on_play_contratos_gain_D', 'value') || 1;
    gainResource(state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      'Hito (Certificado digital)',
      `${player.label} gana +${bonusD} D extra por jugar carta de Contratos.`,
      logger.snapshotSingle(player, before),
    );
  }
}

function resolveBombillaCard(
  state: GameState,
  player: PlayerState,
  card: CardInstance,
  rng: SeededRNG,
  logger: AuditLogger,
  reactionCtx: ReactionContext,
): void {
  const code = card.def.effect_code;
  const params = card.def.params ?? {};
  const before = cloneResources(player.resources);

  const applyWithPrimoCheck = (delta: PartialResources & { draw?: number }, extraNote = ''): void => {
    const working: PartialResources = {
      D: delta.D,
      TL: delta.TL,
      SM: delta.SM,
      SF: delta.SF,
    };
    if (card.def.icon === 'economia' && (working.D ?? 0) >= 2) {
      working.D = resolvePrimoLejanoReactions(reactionCtx, player, card, working.D!);
    }
    const res = applyResourceDelta(state, player, working, {
      chooseOverflow: chooseOverflowResources,
      source: 'card',
    });
    const overflowStr = Object.entries(res.overflowed)
      .map(([k, v]) => `+${v} ${k} desborde`)
      .join(', ');
    const overflowNote = overflowStr ? ` [${overflowStr}]` : '';
    let drawnNote = '';
    if (delta.draw && delta.draw > 0) {
      const d = drawCards(state, player, delta.draw, rng, logger, 'turn_cards');
      drawnNote = ` Roba ${d} carta(s).`;
    }
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      `Oportunidad: ${card.displayName}`,
      `${player.label} juega "${card.displayName}".${extraNote}${overflowNote}${drawnNote}`,
      logger.snapshotSingle(player, before),
    );
  };

  if (code === 'gain') {
    applyWithPrimoCheck(params as PartialResources & { draw?: number });
    return;
  }

  if (code === 'parasite_pact') {
    const exists = state.pacts.some((p) => p.cardId === params.pact_id);
    const delta = (exists ? params.if_exists : params.else) as PartialResources;
    applyWithPrimoCheck(delta, exists ? ' (pacto activo en mesa)' : ' (sin pacto en mesa)');
    return;
  }

  if (code === 'parasite_matrimonio') {
    // Punto 7.2: Amante secreta es Bombilla, no Perrería
    const marriagePacts = state.pacts.filter((p) => p.cardId === 'matrimonio');
    const exists = marriagePacts.length > 0;
    const gain = (exists ? params.if_exists_gain : params.else_gain) as PartialResources;
    applyResourceDelta(state, player, gain, {
      chooseOverflow: chooseOverflowResources,
      source: 'card',
    });

    const changes: ResourceChangeSnapshot[] = [...logger.snapshotSingle(player, before)];
    if (exists) {
      const marriedIds = new Set<number>();
      for (const p of marriagePacts) {
        for (const m of p.members) {
          if (m !== player.id) marriedIds.add(m);
        }
      }
      const lossSM = Number((params.married_others_loss as PartialResources | undefined)?.SM ?? 1);
      for (const mid of marriedIds) {
        const victim = state.players.find((p) => p.id === mid);
        if (!victim) continue;
        const vBefore = cloneResources(victim.resources);
        loseResource(victim, 'SM', lossSM);
        changes.push(...logger.snapshotSingle(victim, vBefore));
      }
    }

    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      `Oportunidad: ${card.displayName}`,
      exists
        ? `${player.label} juega "${card.displayName}" con Matrimonio en mesa (+2 SM; otros casados pierden 1 SM).`
        : `${player.label} juega "${card.displayName}" sin Matrimonio en mesa (+1 SM).`,
      changes,
    );
    return;
  }

  if (code === 'remote_market_buy_or_1_D') {
    // Chollo en Wallapop: comprar 1 Hito visible ahora o ganar +1 D
    const bought = resolveHitosMarket(state, player, rng, logger, {
      exactDiscount: false,
      maxPurchases: 1,
      sourceLabel: 'Chollo en Wallapop',
    });
    if (bought === 0) {
      gainResource(state, player, 'D', 1, { chooseOverflow: chooseOverflowResources });
      logger.log(
        state.round,
        state.currentAge,
        'turn_cards',
        player,
        `Oportunidad: ${card.displayName}`,
        `${player.label} no compra Hito con "${card.displayName}" y gana +1 D.`,
        logger.snapshotSingle(player, before),
      );
    }
    return;
  }

  if (code === 'discard_1_for_2_D_else_1_D') {
    // Vender ropa en Vinted
    if (player.hand.length >= 1) {
      const worst = sortCardsByRetentionValue(state, player, player.hand)[0];
      discardCardFromHand(state, player, worst.uid);
      applyWithPrimoCheck({ D: 2 }, ` Descarta "${worst.displayName}" por +2 D.`);
    } else {
      applyWithPrimoCheck({ D: 1 }, ' Sin descarte (+1 D).');
    }
    return;
  }

  if (code === 'dice_1d6') {
    const roll = roll1d6WithReroll(
      state,
      player,
      rng,
      logger,
      'turn_cards',
      card.displayName,
      (r) => r <= 2,
    );
    const out = lookupDiceRange(params, roll) ?? {};
    applyWithPrimoCheck(out, ` Tira 1d6 y saca ${roll}.`);
    return;
  }

  if (code === 'mutual_SF_and_self_SM') {
    // Gim bros: elige otro jugador (preferiblemente el menos peligroso, recorriendo en sentido horario)
    const n = state.players.length;
    const startIdx = state.players.findIndex((p) => p.id === player.id);
    const others: PlayerState[] = [];
    for (let offset = 1; offset < n; offset++) {
      others.push(state.players[(startIdx + offset) % n]);
    }
    const buddy = others.sort(
      (a, b) =>
        a.resources.D + a.resources.TL + a.resources.SM + a.hitos.length * 3 -
        (b.resources.D + b.resources.TL + b.resources.SM + b.hitos.length * 3),
    )[0];

    const buddyBefore = cloneResources(buddy.resources);
    const bothSf = Number(params.both_SF ?? 1);
    const selfSm = Number(params.self_SM ?? 1);

    const selfRes = applyResourceDelta(state, player, { SF: bothSf, SM: selfSm }, {
      chooseOverflow: chooseOverflowResources,
      source: 'card',
    });
    const buddyRes = applyResourceDelta(state, buddy, { SF: bothSf }, {
      chooseOverflow: chooseOverflowResources,
      source: 'card',
    });

    const ovParts: string[] = [];
    for (const [k, v] of Object.entries(selfRes.overflowed)) {
      if (v) ovParts.push(`${player.label} +${v} ${k} desborde`);
    }
    for (const [k, v] of Object.entries(buddyRes.overflowed)) {
      if (v) ovParts.push(`${buddy.label} +${v} ${k} desborde`);
    }
    const ovNote = ovParts.length > 0 ? ` [${ovParts.join('; ')}]` : '';

    const changes: ResourceChangeSnapshot[] = [
      ...logger.snapshotSingle(player, before),
      ...logger.snapshotSingle(buddy, buddyBefore),
    ];
    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      player,
      `Oportunidad: ${card.displayName}`,
      `${player.label} entrena con ${buddy.label}: ambos +${bothSf} SF y ${player.label} +${selfSm} SM.${ovNote}`,
      changes,
    );
  }
}

function resolveDiablilloCard(
  state: GameState,
  attacker: PlayerState,
  card: CardInstance,
  rng: SeededRNG,
  logger: AuditLogger,
  reactionCtx: ReactionContext,
): void {
  const code = card.def.effect_code;
  const params = card.def.params ?? {};

  // Selección de objetivo inicial
  let initialTarget: PlayerState;
  let targetPact: PactInstance | undefined;

  if (code === 'richest_rival_lose') {
    const rivals = state.players.filter((p) => p.id !== attacker.id);
    const maxD = Math.max(...rivals.map((p) => p.resources.D));
    const richest = rivals.filter((p) => p.resources.D === maxD);
    initialTarget = chooseBestAttackTarget(state, attacker, richest);
  } else if (code === 'block_pact_income_others_else_discard_1') {
    // Metemierda
    const otherPacts = state.pacts.filter((p) => p.members.some((m) => m !== attacker.id));
    if (otherPacts.length > 0) {
      otherPacts.sort((a, b) => b.level - a.level);
      targetPact = otherPacts[0];
      const otherMemberId = targetPact.members.find((m) => m !== attacker.id)!;
      initialTarget = state.players.find((p) => p.id === otherMemberId)!;
    } else {
      initialTarget = chooseBestAttackTarget(state, attacker);
    }
  } else {
    initialTarget = chooseBestAttackTarget(state, attacker);
  }

  // Resolver pila de reacciones (Escudos y Rebotes ilimitados) ANTES de tirar dados (Punto 6)
  const resolution = resolvePerreriaReactionStack(
    reactionCtx,
    attacker,
    initialTarget,
    card,
    false,
  );
  if (resolution.cancelled) return;

  const finalAttacker = resolution.finalAttacker;
  const target = resolution.finalTarget;
  const targetBefore = cloneResources(target.resources);
  const attackerBefore = cloneResources(finalAttacker.resources);

  // Aplicar efecto de la Perrería sobre `target`
  let detail = '';

  if (code === 'target_lose') {
    const lossDelta: PartialResources = {};
    for (const [k, v] of Object.entries(params)) {
      if (typeof v === 'number') lossDelta[k as 'D' | 'TL' | 'SM' | 'SF'] = -v;
    }
    applyResourceDelta(state, target, lossDelta, { source: 'perreria' });
    detail = `${target.label} sufre "${card.displayName}".`;
  } else if (code === 'target_lose_fallback') {
    const primary = params.primary as 'D' | 'TL' | 'SM' | 'SF';
    const fallback = params.fallback as 'D' | 'TL' | 'SM' | 'SF';
    const amount = Number(params.amount ?? 2);
    const immuneSM = hasHitoPassive(target, 'immune_perreria_SM_loss');

    const paidPrimary =
      primary === 'SM' && immuneSM ? 0 : loseResource(target, primary, amount);
    const rem = amount - paidPrimary;
    if (rem > 0 && !(fallback === 'SM' && immuneSM)) {
      loseResource(target, fallback, rem);
    }
    detail = `${target.label} sufre "${card.displayName}" (pierde ${primary} y resto en ${fallback}).`;
  } else if (code === 'target_pay_2_D_then_SM_else_keep_and_lose_1_SF') {
    // Factura de la luz en ola de frío
    const immuneSM = hasHitoPassive(target, 'immune_perreria_SM_loss');
    const available = target.resources.D + (immuneSM ? 0 : target.resources.SM);
    if (available < 2) {
      loseResource(target, 'SF', 1);
      detail = `${target.label} no llega a 2 entre D y SM: conserva fichas y pierde 1 SF.`;
    } else {
      const payD = Math.min(target.resources.D, 2);
      const paySM = 2 - payD;
      loseResource(target, 'D', payD);
      if (paySM > 0 && !immuneSM) loseResource(target, 'SM', paySM);
      detail = `${target.label} paga ${payD} D y ${paySM} SM por Factura de la luz.`;
    }
  } else if (code === 'target_lose_2_SM_else_keep_and_lose_1_SF') {
    // Cena de Nochebuena con el cuñado
    const immuneSM = hasHitoPassive(target, 'immune_perreria_SM_loss');
    if (immuneSM) {
      detail = `${target.label} es inmune a perder SM por Perrería (Voluntariado).`;
    } else if (target.resources.SM >= 2) {
      loseResource(target, 'SM', 2);
      detail = `${target.label} pierde 2 SM en la Cena de Nochebuena.`;
    } else {
      loseResource(target, 'SF', 1);
      detail = `${target.label} tiene menos de 2 SM: conserva SM y pierde 1 SF por ardor de estómago.`;
    }
  } else if (code === 'steal_1_D_else_target_lose_1_SM') {
    // Cena a escote
    if (target.resources.D >= 1) {
      loseResource(target, 'D', 1);
      gainResource(state, finalAttacker, 'D', 1, { chooseOverflow: chooseOverflowResources });
      detail = `${target.label} entrega 1 D a ${finalAttacker.label} por Cena a escote.`;
    } else {
      if (!hasHitoPassive(target, 'immune_perreria_SM_loss')) {
        loseResource(target, 'SM', 1);
      }
      detail = `${target.label} tiene 0 D y pierde 1 SM por Cena a escote.`;
    }
  } else if (code === 'richest_rival_lose') {
    const amt = Number(params.D ?? 2);
    loseResource(target, 'D', amt);
    detail = `${target.label} (rival más rico) pierde ${amt} D por Paralela de Hacienda.`;
  } else if (code === 'target_dice_1d6') {
    const roll = rng.rollDie(6);
    const out = lookupDiceRange(params, roll) ?? {};
    const { draw, ...resDelta } = out;
    applyResourceDelta(state, target, resDelta, {
      chooseOverflow: chooseOverflowResources,
      source: 'perreria',
    });
    if (draw && draw > 0) {
      const drawn = drawCards(state, target, draw, rng, logger, 'turn_cards');
      detail = `${target.label} tira 1d6 (${roll}) en "${card.displayName}", se libra y roba ${drawn} carta.`;
    } else {
      detail = `${target.label} tira 1d6 (${roll}) y sufre el efecto de "${card.displayName}".`;
    }
  } else if (code === 'block_pact_income_others_else_discard_1') {
    // Si rebotó hacia attacker, intentar bloquear un pacto de `target`, si no tiene -> pierde 1 carta al azar
    const effectivePact =
      resolution.reboundCount > 0
        ? state.pacts.find((p) => p.members.includes(target.id))
        : targetPact;

    if (effectivePact) {
      for (const m of effectivePact.members) {
        if (m !== finalAttacker.id && !effectivePact.blockedNextRound.includes(m)) {
          effectivePact.blockedNextRound.push(m);
        }
      }
      detail = `${finalAttacker.label} bloquea la próxima renta de "${effectivePact.name}" (excepto para sí mismo).`;
    } else if (target.hand.length > 0) {
      const randomCard = rng.pick(target.hand);
      discardCardFromHand(state, target, randomCard.uid);
      detail = `Sin pactos elegibles: ${target.label} descarta al azar "${randomCard.displayName}".`;
    } else {
      detail = `Sin pactos elegibles y ${target.label} no tiene cartas en mano.`;
    }
  }

  // Debilidad de La Influencer (Punto 9): pierde 1 SM cuando recibe una Perrería que llega a resolverse
  if (target.character.weakness.code === 'on_perreria_or_pact_rejected') {
    loseResource(target, 'SM', 1);
    detail += ' [Debilidad La Influencer: -1 SM]';
  }

  const changes: ResourceChangeSnapshot[] = [
    ...logger.snapshotSingle(target, targetBefore),
    ...(finalAttacker.id !== target.id ? logger.snapshotSingle(finalAttacker, attackerBefore) : []),
  ];

  logger.log(
    state.round,
    state.currentAge,
    'turn_cards',
    finalAttacker,
    `Perrería: ${card.displayName}`,
    detail,
    changes,
  );
}

function resolvePunaladaTrapera(
  state: GameState,
  attacker: PlayerState,
  card: CardInstance,
  logger: AuditLogger,
  reactionCtx: ReactionContext,
): void {
  const sharedPacts = state.pacts.filter(
    (p) => p.members.length >= 2 && p.members.includes(attacker.id),
  );

  // Modo normal: traicionar 1 Pacto compartido
  if (sharedPacts.length > 0) {
    // Priorizar Nivel 2 para robar 2 recursos
    sharedPacts.sort((a, b) => b.level - a.level);
    const pact = sharedPacts[0];
    const victimId = pact.members.find((m) => m !== attacker.id)!;
    const initialVictim = state.players.find((p) => p.id === victimId)!;

    const resolution = resolvePerreriaReactionStack(
      reactionCtx,
      attacker,
      initialVictim,
      card,
      false,
    );
    if (resolution.cancelled) return;

    const winner = resolution.finalAttacker;
    const expelled = resolution.finalTarget;
    const wasLvl2 = pact.level === 2;

    // Expulsar a `expelled` y dejar a `winner` cobrando Nivel 1 solo
    pact.members = [winner.id];
    pact.level = 1;
    state.metrics.punaladasBetrayal += 1;

    const winnerBefore = cloneResources(winner.resources);
    const expelledBefore = cloneResources(expelled.resources);

    let stealNote = '';
    if (wasLvl2) {
      const stealCount = Number(card.def.params?.lvl2_steal ?? 2);
      const stolenList: string[] = [];
      for (let i = 0; i < stealCount; i++) {
        const w = getResourceWeights(state, winner);
        const available = (['D', 'TL', 'SM'] as const).filter(
          (k) => expelled.resources[k] > 0,
        );
        if (available.length === 0) break;
        available.sort((a, b) => w[b] - w[a]);
        const pickKey = available[0];
        loseResource(expelled, pickKey, 1);
        gainResource(state, winner, pickKey, 1, { chooseOverflow: chooseOverflowResources });
        stolenList.push(pickKey);
      }
      stealNote = ` Al ser Nivel 2, roba ${stolenList.length} recurso(s): [${stolenList.join(', ')}].`;
    }

    // Debilidad de La Influencer al recibir Perrería resuelta
    if (expelled.character.weakness.code === 'on_perreria_or_pact_rejected') {
      loseResource(expelled, 'SM', 1);
      stealNote += ' [Debilidad La Influencer: -1 SM]';
    }

    const changes: ResourceChangeSnapshot[] = [
      ...logger.snapshotSingle(winner, winnerBefore),
      ...logger.snapshotSingle(expelled, expelledBefore),
    ];

    logger.log(
      state.round,
      state.currentAge,
      'turn_cards',
      winner,
      'Puñalada trapera (Traición)',
      `${winner.label} expulsa a ${expelled.label} de "${pact.name}" y se queda cobrando Nivel 1 en solitario.${stealNote}`,
      changes,
    );
    return;
  }

  // Plan B (sin Pactos activos): roba inmediatamente 1 renta de un Pacto ajeno (Punto 4)
  const foreignPacts = state.pacts.filter((p) => !p.members.includes(attacker.id));
  if (foreignPacts.length === 0) return;

  foreignPacts.sort((a, b) => b.level - a.level);
  const pact = foreignPacts[0];
  const rentAmount = pact.level === 2 ? pact.lvl2 : pact.lvl1;

  // Elegir al socio del pacto con más fichas de ese recurso
  const members = pact.members
    .map((id) => state.players.find((p) => p.id === id)!)
    .filter(Boolean);
  members.sort((a, b) => b.resources[pact.incomeResource] - a.resources[pact.incomeResource]);
  const victim = members[0];

  // Punto 5.1: Abogado picapleitos contra Plan B solo anula el robo
  const resolution = resolvePerreriaReactionStack(
    reactionCtx,
    attacker,
    victim,
    card,
    true,
  );
  if (resolution.cancelled) return;

  state.metrics.punaladasPlanB += 1;
  const attackerBefore = cloneResources(attacker.resources);
  const victimBefore = cloneResources(victim.resources);

  const stolen = loseResource(victim, pact.incomeResource, rentAmount);
  if (stolen > 0) {
    gainResource(state, attacker, pact.incomeResource, stolen, {
      chooseOverflow: chooseOverflowResources,
    });
  }

  if (victim.character.weakness.code === 'on_perreria_or_pact_rejected') {
    loseResource(victim, 'SM', 1);
  }

  const changes: ResourceChangeSnapshot[] = [
    ...logger.snapshotSingle(attacker, attackerBefore),
    ...logger.snapshotSingle(victim, victimBefore),
  ];

  logger.log(
    state.round,
    state.currentAge,
    'turn_cards',
    attacker,
    'Puñalada trapera (Plan B)',
    `${attacker.label} roba ${stolen} ${pact.incomeResource} a ${victim.label} (renta de "${pact.name}", Nivel ${pact.level}).`,
    changes,
  );
}
