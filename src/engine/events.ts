import type {
  GameState,
  PartialResources,
  PlayerState,
  ResourceChangeSnapshot,
  SystemEventDef,
} from './types';
import type { SeededRNG } from './prng';
import type { AuditLogger } from './logger';
import { cloneResources } from './logger';
import {
  applyResourceDelta,
  canUseAmigoRata,
  discardCardFromHand,
  gainResource,
  getEventImmunitySources,
  getHitoPassiveValue,
  hasHitoPassive,
  isImmuneToEventResourceLoss,
  loseResource,
} from './resources';
import { offerEventShieldReaction } from './reactions';
import type { ReactionContext } from './reactions';
import {
  chooseOverflowResources,
  choosePaymentOption,
  sortCardsByRetentionValue,
} from './bot';

/**
 * Fase 1: Fase del Sistema (Global)
 * 1. Envejecimiento (-1 SF en rondas 3, 5, 7) + comprobación El Tradicional en Ronda 5
 * 2. Evento del Sistema (rondas 2 a 8): debilidad Criptobro, reacciones Fase 1 (Escudos y Abogado Plan B), efecto global
 * 3. Cobro de Pactos activos (respetando Metemierda y Reforma legal)
 */
export function resolveSystemPhase(
  state: GameState,
  rng: SeededRNG,
  logger: AuditLogger,
  reactionCtx: ReactionContext,
  startSeatOffset = 0,
): void {
  const n = state.players.length;
  const orderedPlayers: PlayerState[] = [];
  for (let i = 0; i < n; i++) {
    orderedPlayers.push(state.players[(startSeatOffset + i) % n]);
  }

  // 1. Envejecimiento
  if (state.data.config.aging_rounds.includes(state.round)) {
    for (const player of orderedPlayers) {
      const before = cloneResources(player.resources);
      if (player.character.advantage.code === 'aging_save_1d6') {
        const successOn = (player.character.advantage.success_on as number[]) ?? [5, 6];
        const roll = rng.rollDie(6);
        if (successOn.includes(roll)) {
          logger.log(
            state.round,
            state.currentAge,
            'system',
            player,
            'Envejecimiento (El Montañero)',
            `${player.label} cumple ${state.currentAge} años, saca ${roll} en 1d6 e ignora -1 SF.`,
          );
          continue;
        }
        loseResource(player, 'SF', 1);
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          'Envejecimiento (El Montañero)',
          `${player.label} cumple ${state.currentAge} años, saca ${roll} en 1d6 y pierde 1 SF.`,
          logger.snapshotSingle(player, before),
        );
      } else {
        loseResource(player, 'SF', 1);
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          'Envejecimiento',
          `${player.label} cumple ${state.currentAge} años y pierde 1 SF.`,
          logger.snapshotSingle(player, before),
        );
      }

      // Hito Aprobar las oposiciones: +1 D al inicio de cada ronda de envejecimiento
      if (hasHitoPassive(player, 'on_aging_round_gain_D')) {
        const opoBefore = cloneResources(player.resources);
        const bonusD = getHitoPassiveValue(player, 'on_aging_round_gain_D', 'value') || 1;
        gainResource(state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          'Hito (Aprobar las oposiciones)',
          `${player.label} gana +${bonusD} D al inicio de la ronda de envejecimiento (${state.currentAge} años).`,
          logger.snapshotSingle(player, opoBefore),
        );
      }
    }
  }

  // Debilidad de El Tradicional en Ronda 5 (45 años): -2 SM si no tiene ningún Hito [Hogar]
  if (state.round === 5) {
    for (const player of state.players) {
      if (player.character.weakness.code === 'no_hogar_at_round_5') {
        const hasHogar = player.hitos.some((h) => h.tags.includes('hogar'));
        if (!hasHogar) {
          const before = cloneResources(player.resources);
          const lossMap = (player.character.weakness.loss as PartialResources) ?? { SM: 2 };
          for (const [k, v] of Object.entries(lossMap)) {
            if (v) loseResource(player, k as 'D' | 'TL' | 'SM' | 'SF', v);
          }
          logger.log(
            state.round,
            state.currentAge,
            'system',
            player,
            'Debilidad (El Tradicional)',
            `${player.label} llega a los 45 años sin ningún Hito [Hogar] y pierde 2 SM.`,
            logger.snapshotSingle(player, before),
          );
        }
      }
    }
  }

  // 2. Evento del Sistema (a partir de event_start_round = 2)
  state.activeEvent = null;
  if (state.round >= state.data.config.event_start_round && state.eventDeck.length > 0) {
    const event = state.eventDeck.pop()!;
    state.activeEvent = event;
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      'Evento del Sistema',
      `Se revela "${event.name}" [${event.icon}] (${event.negative ? 'Negativo' : 'Positivo/Mixto'}).`,
    );

    // Debilidad de El Criptobro: al inicio de cada Evento de Economía negativo pierde 1 D adicional
    // (Punto 9: Fondo indexado no anula su debilidad propia de personaje)
    if (event.icon === 'economia' && event.negative) {
      for (const player of state.players) {
        if (player.character.weakness.code === 'extra_loss_economy_negative_event') {
          const before = cloneResources(player.resources);
          const lossD = Number((player.character.weakness.loss as PartialResources | undefined)?.D ?? 1);
          loseResource(player, 'D', lossD);
          logger.log(
            state.round,
            state.currentAge,
            'system',
            player,
            'Debilidad (El Criptobro)',
            `${player.label} pierde ${lossD} D adicional por Evento de Economía negativo.`,
            logger.snapshotSingle(player, before),
          );
        }
      }
    }

    // Reacciones en Fase 1 (Escudos correspondientes o Plan B de Abogado picapleitos, Punto 5.2)
    if (event.negative) {
      for (const player of orderedPlayers) {
        if (
          event.effect_code === 'money_costs_plus_1_round' &&
          hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')
        ) {
          logger.log(
            state.round,
            state.currentAge,
            'system',
            player,
            `Inmunidad (${event.name})`,
            `${player.label} inmune a Inflación galopante por [Hipoteca a tipo fijo].`,
          );
          continue;
        }
        if (isPassivelyImmuneToEntireEvent(player, event)) continue;
        offerEventShieldReaction(reactionCtx, player, event);
      }
    }

    // Resolución inmediata del Evento del Sistema
    resolveSystemEventEffect(state, event, logger);
  }

  // 3. Cobro de Pactos activos
  const reformaExtra =
    state.activeEvent?.effect_code === 'block_new_pacts_and_pact_income_plus_1' ? 1 : 0;

  for (const pact of state.pacts) {
    const baseIncome = pact.level === 2 ? pact.lvl2 : pact.lvl1;
    const totalIncome = baseIncome + reformaExtra;

    for (const memberId of pact.members) {
      const player = state.players.find((p) => p.id === memberId);
      if (!player) continue;

      if (pact.blockedNextRound.includes(memberId)) {
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          'Cobro de Pacto bloqueado (Metemierda)',
          `${player.label} no cobra la renta de "${pact.name}" esta ronda por efecto de Metemierda.`,
        );
        continue;
      }

      const before = cloneResources(player.resources);
      gainResource(state, player, pact.incomeResource, totalIncome, {
        chooseOverflow: chooseOverflowResources,
      });
      logger.log(
        state.round,
        state.currentAge,
        'system',
        player,
        'Cobro de Pacto',
        `${player.label} cobra +${totalIncome} ${pact.incomeResource} de "${pact.name}" (Nivel ${pact.level}${pact.members.length === 1 ? ', en solitario' : ''}${reformaExtra ? ', +1 Reforma legal' : ''}).`,
        logger.snapshotSingle(player, before),
      );
    }

    // Limpiar bloqueos de Metemierda tras la Fase del Sistema
    pact.blockedNextRound = [];
  }
}

function isPassivelyImmuneToEntireEvent(player: PlayerState, event: SystemEventDef): boolean {
  if (event.icon === 'vivienda' && hasHitoPassive(player, 'immune_vivienda_all')) {
    return true;
  }
  if (
    event.effect_code === 'money_costs_plus_1_round' &&
    hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any')
  ) {
    return true;
  }
  if (
    event.effect_code === 'richest_pay_D' &&
    hasHitoPassive(player, 'immune_event_D_loss')
  ) {
    return true;
  }
  if (
    event.effect_code === 'block_economy_exchanges_round' &&
    player.character.advantage.code === 'immune_event_block_or_TL_loss'
  ) {
    return true;
  }
  if (
    event.effect_code === 'all_choose_loss' &&
    event.id === 'burocracia_infernal' &&
    (player.character.advantage.code === 'immune_event_block_or_TL_loss' ||
      hasHitoPassive(player, 'immune_event_TL_loss'))
  ) {
    return true;
  }
  return false;
}

function resolveSystemEventEffect(
  state: GameState,
  event: SystemEventDef,
  logger: AuditLogger,
): void {
  const code = event.effect_code;

  // Efectos pasivos/continuos que se consultan durante los turnos:
  if (
    code === 'money_costs_plus_1_round' ||
    code === 'block_economy_exchanges_round' ||
    code === 'block_SF_healing_round' ||
    code === 'move_1d6_unless_pay_1_D_or_TL' ||
    code === 'block_new_pacts_and_pact_income_plus_1'
  ) {
    return;
  }

  if (code === 'all_gain' || code === 'all_gain_SM_and_block_perrerias') {
    const gain = event.gain ?? {};
    const changes: ResourceChangeSnapshot[] = [];
    for (const player of state.players) {
      const before = cloneResources(player.resources);
      applyResourceDelta(state, player, gain, {
        chooseOverflow: chooseOverflowResources,
        source: 'event',
      });
      changes.push(...logger.snapshotSingle(player, before));
    }
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      `Todos los jugadores reciben la ganancia del evento.`,
      changes,
    );
    return;
  }

  if (code === 'all_gain_D_poorest_2') {
    const minD = Math.min(...state.players.map((p) => p.resources.D));
    const changes: ResourceChangeSnapshot[] = [];
    for (const player of state.players) {
      const before = cloneResources(player.resources);
      const amt = player.resources.D === minD ? 2 : 1;
      gainResource(state, player, 'D', amt, { chooseOverflow: chooseOverflowResources });
      changes.push(...logger.snapshotSingle(player, before));
    }
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      `Todos ganan +1 D (empatados con menos D [${minD}] ganan +2 D).`,
      changes,
    );
    return;
  }

  if (code === 'richest_pay_D') {
    const maxD = Math.max(...state.players.map((p) => p.resources.D));
    const amt = event.amount ?? 2;
    const changes: ResourceChangeSnapshot[] = [];
    for (const player of state.players) {
      if (player.resources.D !== maxD) continue;
      if (player.roundFlags.ignoresCurrentEvent) continue;
      const imm = getEventImmunitySources(state, player, 'D');
      if (imm.length > 0) {
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `Inmunidad (${event.name})`,
          `${player.label} inmune por [${imm.join(', ')}].`,
        );
        continue;
      }
      const before = cloneResources(player.resources);
      let toPay = amt;
      if (toPay > 0 && canUseAmigoRata(player)) {
        player.roundFlags.amigoRataUsedThisRound = true;
        toPay = Math.max(0, toPay - 1);
      }
      loseResource(player, 'D', toPay);
      changes.push(...logger.snapshotSingle(player, before));
    }
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      `Quien tiene más Dinero (${maxD} D) paga hasta ${amt} D.`,
      changes,
    );
    return;
  }

  if (code === 'all_lose') {
    const loss = event.loss ?? {};
    const changes: ResourceChangeSnapshot[] = [];
    for (const player of state.players) {
      if (player.roundFlags.ignoresCurrentEvent) continue;
      const before = cloneResources(player.resources);
      for (const [k, v] of Object.entries(loss)) {
        if (!v) continue;
        const key = k as 'D' | 'TL' | 'SM' | 'SF';
        const imm = getEventImmunitySources(state, player, key);
        if (imm.length > 0) {
          logger.log(
            state.round,
            state.currentAge,
            'system',
            player,
            `Inmunidad (${event.name})`,
            `${player.label} inmune a pérdida de ${key} por [${imm.join(', ')}].`,
          );
          continue;
        }
        let toPay = v;
        if (key === 'D' && toPay > 0 && canUseAmigoRata(player)) {
          player.roundFlags.amigoRataUsedThisRound = true;
          toPay = Math.max(0, toPay - 1);
        }
        loseResource(player, key, toPay);
      }
      changes.push(...logger.snapshotSingle(player, before));
    }
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      `Se aplican pérdidas globales del evento.`,
      changes,
    );
    return;
  }

  if (code === 'all_choose_loss') {
    const options = event.options ?? [];
    const changes: ResourceChangeSnapshot[] = [];
    for (const player of state.players) {
      if (player.roundFlags.ignoresCurrentEvent) continue;
      if (event.icon === 'vivienda' && hasHitoPassive(player, 'immune_vivienda_all')) {
        const imm = getEventImmunitySources(state, player);
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `Inmunidad (${event.name})`,
          `${player.label} inmune por [${imm.join(', ')}].`,
        );
        continue;
      }

      // Si es inmune a alguna de las opciones de pérdida (ej. La Funcionaria/Furgoneta camper en Burocracia o Fondo indexado/Terapia en Fondo buitre), elige esa opción sin coste
      const freeOption = options.find((opt) =>
        Object.keys(opt).every((k) =>
          isImmuneToEventResourceLoss(state, player, k as 'D' | 'TL' | 'SM' | 'SF'),
        ),
      );
      if (freeOption) {
        const resKey = Object.keys(freeOption)[0] as 'D' | 'TL' | 'SM' | 'SF';
        const imm = getEventImmunitySources(state, player, resKey);
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `Inmunidad (${event.name})`,
          `${player.label} inmune por [${imm.join(', ')}].`,
        );
        continue;
      }

      // El Amigo Rata puede elegir pagar 1 D e ignorarlo
      const has1DOption = options.some((opt) => opt.D === 1 && Object.keys(opt).length === 1);
      if (has1DOption && canUseAmigoRata(player)) {
        player.roundFlags.amigoRataUsedThisRound = true;
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `El Amigo Rata (${event.name})`,
          `${player.label} elige pagar 1 D y lo ignora con El Amigo Rata.`,
        );
        continue;
      }

      const before = cloneResources(player.resources);
      const chosen = choosePaymentOption(state, player, options);
      for (const [k, v] of Object.entries(chosen)) {
        if (v) loseResource(player, k as 'D' | 'TL' | 'SM' | 'SF', v);
      }
      changes.push(...logger.snapshotSingle(player, before));
    }
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      `Cada jugador afectado elige una forma de pago (regla de pagos opcionales).`,
      changes,
    );
    return;
  }

  if (code === 'all_pay_or_lose_SF') {
    // Ola de calor de 45 grados: quien no pague 1 D o 1 TL pierde 1 SF
    const payOptions = event.pay_options ?? [{ D: 1 }, { TL: 1 }];
    const sfLoss = event.loss?.SF ?? 1;
    const changes: ResourceChangeSnapshot[] = [];

    for (const player of state.players) {
      if (player.roundFlags.ignoresCurrentEvent) continue;

      if (canUseAmigoRata(player)) {
        player.roundFlags.amigoRataUsedThisRound = true;
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `El Amigo Rata (${event.name})`,
          `${player.label} ignora el pago de 1 D de Ola de calor con El Amigo Rata.`,
        );
        continue;
      }

      const before = cloneResources(player.resources);
      // Puede elegir entre pagar 1 D, pagar 1 TL, o asumir perder 1 SF
      const allChoices: PartialResources[] = [...payOptions, { SF: sfLoss }];
      const chosen = choosePaymentOption(state, player, allChoices);
      for (const [k, v] of Object.entries(chosen)) {
        if (v) loseResource(player, k as 'D' | 'TL' | 'SM' | 'SF', v);
      }
      changes.push(...logger.snapshotSingle(player, before));
    }
    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      `Jugadores pagan 1 D / 1 TL o pierden ${sfLoss} SF.`,
      changes,
    );
    return;
  }

  if (code === 'all_pay_2_D_then_SM_or_discard_1') {
    // Derrama en la comunidad (Punto 8): si no llega a 2 entre D y SM, conserva fichas y descarta 1 carta
    const changes: ResourceChangeSnapshot[] = [];
    for (const player of state.players) {
      if (player.roundFlags.ignoresCurrentEvent) continue;
      if (hasHitoPassive(player, 'immune_vivienda_all')) {
        const imm = getEventImmunitySources(state, player);
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `Inmunidad (${event.name})`,
          `${player.label} inmune por [${imm.join(', ')}].`,
        );
        continue;
      }

      const before = cloneResources(player.resources);
      const immD = getEventImmunitySources(state, player, 'D');
      const immSM = getEventImmunitySources(state, player, 'SM');
      const immuneD = immD.length > 0;
      const immuneSM = immSM.length > 0;

      let required = 2;
      if (canUseAmigoRata(player) && player.resources.D > 0) {
        player.roundFlags.amigoRataUsedThisRound = true;
        required = 1;
      }

      const available = player.resources.D + player.resources.SM;
      if (available < required) {
        // Conserva fichas y descarta 1 carta
        if (player.hand.length > 0) {
          const worst = sortCardsByRetentionValue(state, player, player.hand)[0];
          discardCardFromHand(state, player, worst.uid);
          logger.log(
            state.round,
            state.currentAge,
            'system',
            player,
            'Derrama en la comunidad (Descarte)',
            `${player.label} no llega a ${required} fichas entre D y SM: conserva sus fichas y descarta "${worst.displayName}".`,
          );
        }
      } else {
        const payD = Math.min(player.resources.D, required);
        const paySM = required - payD;
        if (payD > 0) {
          if (immuneD) {
            logger.log(
              state.round,
              state.currentAge,
              'system',
              player,
              `Inmunidad (${event.name})`,
              `${player.label} inmune a pérdida de D por [${immD.join(', ')}].`,
            );
          } else {
            loseResource(player, 'D', payD);
          }
        }
        if (paySM > 0) {
          if (immuneSM) {
            logger.log(
              state.round,
              state.currentAge,
              'system',
              player,
              `Inmunidad (${event.name})`,
              `${player.label} inmune a pérdida de SM por [${immSM.join(', ')}].`,
            );
          } else {
            loseResource(player, 'SM', paySM);
          }
        }
        changes.push(...logger.snapshotSingle(player, before));
      }
    }
    if (changes.length > 0) {
      logger.log(
        state.round,
        state.currentAge,
        'system',
        null,
        `Efecto: ${event.name}`,
        `Pagos de Derrama en la comunidad resueltos.`,
        changes,
      );
    }
    return;
  }

  if (code === 'pass_1_card_left_and_lose_1_SM') {
    // Crisis existencial colectiva (Punto 8): inmunes quedan fuera del círculo de pase
    const activePlayers = state.players.filter((p) => !p.roundFlags.ignoresCurrentEvent);
    const changes: ResourceChangeSnapshot[] = [];

    // 1. Pérdida de 1 SM (respetando Terapia semanal con log explícito)
    for (const player of activePlayers) {
      const immSM = getEventImmunitySources(state, player, 'SM');
      if (immSM.length > 0) {
        logger.log(
          state.round,
          state.currentAge,
          'system',
          player,
          `Inmunidad (${event.name})`,
          `${player.label} inmune a pérdida de SM por [${immSM.join(', ')}].`,
        );
        continue;
      }
      const before = cloneResources(player.resources);
      loseResource(player, 'SM', 1);
      changes.push(...logger.snapshotSingle(player, before));
    }

    // 2. Pase de 1 carta a la izquierda dentro del anillo de jugadores no inmunes
    const ringWithCards = activePlayers.filter((p) => p.hand.length > 0);
    let swapped = false;
    if (ringWithCards.length >= 2) {
      swapped = true;
      const selectedCards = ringWithCards.map((p) => {
        const worst = sortCardsByRetentionValue(state, p, p.hand)[0];
        const idx = p.hand.findIndex((c) => c.uid === worst.uid);
        return p.hand.splice(idx, 1)[0];
      });
      for (let i = 0; i < ringWithCards.length; i++) {
        const receiver = ringWithCards[(i + 1) % ringWithCards.length];
        receiver.hand.push(selectedCards[i]);
      }
    }

    const detailMsg =
      activePlayers.length === 0
        ? 'Ningún jugador resulta afectado por Crisis existencial colectiva.'
        : swapped
          ? `${activePlayers.length} jugador(es) afectados pierden 1 SM y pasan 1 carta a su izquierda.`
          : activePlayers.length === 1
            ? `${activePlayers[0].label} es el único afectado: pierde 1 SM sin intercambio de cartas.`
            : `${activePlayers.length} jugador(es) afectados pierden 1 SM sin intercambio de cartas (menos de 2 con cartas en mano).`;

    logger.log(
      state.round,
      state.currentAge,
      'system',
      null,
      `Efecto: ${event.name}`,
      detailMsg,
      changes,
    );
  }
}
