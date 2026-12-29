import type {
  GameState,
  NormalResourceKey,
  PartialResources,
  PlayerState,
} from './types';
import type { SeededRNG } from './prng';
import type { AuditLogger } from './logger';
import { cloneResources } from './logger';
import {
  applyResourceDelta,
  canUseAmigoRata,
  drawCards,
  gainResource,
  getHitoPassiveValue,
  getMaxHitosPerPlayer,
  hasHitoPassive,
  isInflationActiveForPlayer,
  loseResource,
  NORMAL_RESOURCES,
  payCost,
} from './resources';
import {
  chooseBoardExchangeOrPlanB,
  chooseOverflowResources,
  choosePaymentOption,
  computeEffectiveHitoCost,
  estimateBoardSpaceValue,
  evaluateHitoValue,
  getResourceWeights,
  lookupDiceRange,
} from './bot';

/**
 * Permite a `player` comprar Hitos visibles del escaparate respetando:
 * - `max_hitos_per_player` (tope global por jugador, ej. 4 en v1.3)
 * - `max_hitos_per_market_visit` (máximo por visita a Casilla 1, ej. 2 en v1.3)
 * - `options.maxPurchases` (ej. 1 con Chollo en Wallapop)
 * Si `exactDiscount` es true, el primer Hito comprado aplica -1 recurso (caída exacta en Casilla 1).
 */
export function resolveHitosMarket(
  state: GameState,
  player: PlayerState,
  rng: SeededRNG,
  logger: AuditLogger,
  options: { exactDiscount: boolean; maxPurchases?: number; sourceLabel: string },
): number {
  let boughtCount = 0;
  let remainingExactDiscount = options.exactDiscount;
  const maxPerVisit =
    options.maxPurchases ?? state.data.config.max_hitos_per_market_visit ?? Infinity;
  const maxPerPlayer = getMaxHitosPerPlayer(state);

  while (
    boughtCount < maxPerVisit &&
    player.hitos.length < maxPerPlayer &&
    state.hitosMarket.length > 0
  ) {
    let bestIdx = -1;
    let bestVal = 0.25; // Umbral mínimo positivo para comprar racionalmente
    let bestComputed = null;

    for (let i = 0; i < state.hitosMarket.length; i++) {
      const hito = state.hitosMarket[i];
      const computed = computeEffectiveHitoCost(state, player, hito, remainingExactDiscount);
      if (!computed.affordable) continue;
      const val = evaluateHitoValue(state, player, hito, computed);
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
        bestComputed = computed;
      }
    }

    if (bestIdx === -1 || !bestComputed) break;

    // Comprobar ANTES de añadir el Hito recién comprado si ya poseía Vecino que te recoge los paquetes
    const hadVecinoPaquetesBefore = hasHitoPassive(player, 'on_buy_hito_draw');
    const hadHipotecaBefore = hasHitoPassive(player, 'immune_inflacion_and_hito_discount_any');

    const [hito] = state.hitosMarket.splice(bestIdx, 1);
    const before = cloneResources(player.resources);

    payCost(player, bestComputed.cost);
    player.hitos.push(hito);
    state.metrics.hitosBoughtById[hito.id] = (state.metrics.hitosBoughtById[hito.id] ?? 0) + 1;
    boughtCount += 1;
    const usedExactDiscount = remainingExactDiscount;
    remainingExactDiscount = false;

    const extras: string[] = [];

    if (
      hadHipotecaBefore &&
      state.activeEvent?.effect_code === 'money_costs_plus_1_round' &&
      !player.roundFlags.ignoresCurrentEvent
    ) {
      extras.push('inmune a Inflación por Hipoteca a tipo fijo');
    }

    // Efecto on_buy del Hito (respetando no_overflow: true en Gimnasio al que sí vas)
    if (hito.on_buy) {
      const { draw, no_overflow, ...resDelta } = hito.on_buy;
      const buyRes = applyResourceDelta(state, player, resDelta, {
        chooseOverflow: chooseOverflowResources,
        allowSfOverflow: !no_overflow,
        source: 'other',
      });
      const buyOverflow = Object.entries(buyRes.overflowed)
        .map(([k, v]) => `+${v} ${k} desborde`)
        .join(', ');
      if (buyOverflow) extras.push(buyOverflow);
      if (draw && draw > 0) {
        const actuallyDrawn = drawCards(state, player, draw, rng, logger, 'turn_market');
        extras.push(`roba ${actuallyDrawn} carta(s)`);
      }
    }

    // Pasiva Vecino que te recoge los paquetes: al comprar otro Hito posterior, roba 1 carta (máx. 1 vez/ronda)
    if (hadVecinoPaquetesBefore && !player.roundFlags.vecinoPaquetesUsedThisRound) {
      player.roundFlags.vecinoPaquetesUsedThisRound = true;
      const drawAmt = getHitoPassiveValue(player, 'on_buy_hito_draw', 'value') || 1;
      const drawn = drawCards(state, player, drawAmt, rng, logger, 'turn_market');
      extras.push(`Vecino paquetes roba ${drawn} carta(s)`);
    }

    // Ventaja de La Influencer: +2 D al comprar un Hito (máximo 1 vez por ronda)
    if (
      player.character.advantage.code === 'on_buy_hito_gain' &&
      !player.roundFlags.influencerBonusUsedThisRound
    ) {
      player.roundFlags.influencerBonusUsedThisRound = true;
      const gainMap = (player.character.advantage.gain as PartialResources) ?? { D: 2 };
      applyResourceDelta(state, player, gainMap, {
        chooseOverflow: chooseOverflowResources,
        source: 'other',
      });
      extras.push('La Influencer +2 D');
    }

    // Reponer inmediatamente del mazo de Hitos
    if (state.hitosDeck.length > 0) {
      const nextHito = state.hitosDeck.pop()!;
      state.hitosMarket.push(nextHito);
    }
    if (state.hitosDeck.length === 0 && state.metrics.hitosDeckEmptyRound === null) {
      state.metrics.hitosDeckEmptyRound = state.round;
    }
    if (
      state.hitosDeck.length === 0 &&
      state.hitosMarket.length === 0 &&
      state.metrics.hitosAllBoughtRound === null
    ) {
      state.metrics.hitosAllBoughtRound = state.round;
    }

    const costStr = NORMAL_RESOURCES.filter((k) => bestComputed!.cost[k] > 0)
      .map((k) => `${bestComputed!.cost[k]} ${k}`)
      .join(', ');
    const subNote = bestComputed.usedHippieSub ? ` (sustitución La Hippie con ${bestComputed.usedHippieSub})` : '';
    const extraNote = extras.length > 0 ? ` [${extras.join('; ')}]` : '';
    const purchaseLabel = usedExactDiscount
      ? `${options.sourceLabel} (-1)`
      : options.sourceLabel;

    logger.log(
      state.round,
      state.currentAge,
      'turn_market',
      player,
      `Compra de Hito (${purchaseLabel})`,
      `${player.label} compra "${hito.name}" (Nivel ${hito.level}, ${hito.pts} pts) pagando ${costStr || '0'}${subNote}.${extraNote}`,
      logger.snapshotSingle(player, before),
    );
  }

  return boughtCount;
}

/**
 * Tira 1d6 aplicando opcionalmente Hacer la 13-14 (repetir 1 dado una vez por turno).
 */
export function roll1d6WithReroll(
  state: GameState,
  player: PlayerState,
  rng: SeededRNG,
  logger: AuditLogger,
  phase: 'turn_board' | 'turn_cards',
  contextLabel: string,
  isBadRoll: (roll: number) => boolean,
): number {
  let roll = rng.rollDie(6);
  if (
    hasHitoPassive(player, 'reroll_1_die_per_turn') &&
    !player.turnFlags.rerollUsedThisTurn &&
    isBadRoll(roll)
  ) {
    player.turnFlags.rerollUsedThisTurn = true;
    const second = rng.rollDie(6);
    logger.log(
      state.round,
      state.currentAge,
      phase,
      player,
      'Hacer la 13-14 (Repetición)',
      `${player.label} repite el dado de ${contextLabel}: ${roll} -> ${second}.`,
    );
    roll = second;
  }
  return roll;
}

/**
 * Ejecuta Fase 2.1: Movimiento (2d6 o 1d6 por Huelga de transporte), paso/caída en Mercado y resolución de casilla.
 */
export function resolveMovementAndBoard(
  state: GameState,
  player: PlayerState,
  rng: SeededRNG,
  logger: AuditLogger,
): void {
  const boardLen = state.data.board.length;

  // Comprobar Huelga de transporte (Evento #13, icono Vivienda)
  let diceCount = 2;
  const strikeActive =
    state.activeEvent?.effect_code === 'move_1d6_unless_pay_1_D_or_TL' &&
    !player.roundFlags.ignoresCurrentEvent &&
    !hasHitoPassive(player, 'immune_vivienda_all');

  if (strikeActive) {
    // Decidir si pagar 1 D (o usar Amigo Rata) o 1 TL para tirar 2d6, o conformarse con 1d6
    const w = getResourceWeights(state, player);
    if (canUseAmigoRata(player)) {
      player.roundFlags.amigoRataUsedThisRound = true;
      logger.log(
        state.round,
        state.currentAge,
        'turn_move',
        player,
        'Huelga de transporte (El Amigo Rata)',
        `${player.label} ignora el pago de 1 D del Uber con El Amigo Rata y tira 2d6.`,
      );
    } else if (
      player.position >= boardLen - 10 &&
      (player.resources.D > 0 || player.resources.TL > 0) &&
      Math.min(player.resources.D > 0 ? w.D : 99, player.resources.TL > 0 ? w.TL : 99) <= 1.5
    ) {
      const payKey: NormalResourceKey =
        player.resources.D > 0 && (player.resources.TL === 0 || w.D <= w.TL) ? 'D' : 'TL';
      const before = cloneResources(player.resources);
      loseResource(player, payKey, 1);
      logger.log(
        state.round,
        state.currentAge,
        'turn_move',
        player,
        'Huelga de transporte (Pago 2d6)',
        `${player.label} paga 1 ${payKey} para moverse con 2d6.`,
        logger.snapshotSingle(player, before),
      );
    } else {
      diceCount = 1;
    }
  }

  let d1 = rng.rollDie(6);
  const d2 = diceCount === 2 ? rng.rollDie(6) : 0;
  let steps = d1 + d2;
  const rollNotes: string[] = [diceCount === 2 ? `2d6 (${d1}+${d2}=${steps})` : `1d6 (${d1})`];

  // Coche familiar (etiqueta ECO): una vez por turno +/- 1 al total de movimiento
  if (
    hasHitoPassive(player, 'movement_mod_plus_minus_1_per_turn') &&
    !player.turnFlags.movementModUsedThisTurn
  ) {
    const candidates = [
      { mod: 0, s: steps },
      { mod: 1, s: steps + 1 },
      { mod: -1, s: Math.max(1, steps - 1) },
    ];
    let bestMod = 0;
    let bestVal = -Infinity;
    for (const c of candidates) {
      const targetPos = (player.position + c.s) % boardLen;
      const targetSpace = state.data.board[targetPos];
      const passedMarket = player.position + c.s >= boardLen;
      const exactMarket = targetPos === 0;
      let val = estimateBoardSpaceValue(state, player, targetSpace, exactMarket);
      if (passedMarket && !exactMarket) {
        val += estimateBoardSpaceValue(state, player, state.data.board[0], false);
      }
      if (val > bestVal) {
        bestVal = val;
        bestMod = c.mod;
      }
    }
    if (bestMod !== 0) {
      player.turnFlags.movementModUsedThisTurn = true;
      steps = Math.max(1, steps + bestMod);
      rollNotes.push(`Coche familiar ${bestMod > 0 ? '+1' : '-1'} -> ${steps}`);
    }
  }

  const prevPos = player.position;
  const rawNext = prevPos + steps;
  const passedMarket = rawNext > boardLen;
  const newPos = rawNext % boardLen;
  const landedExactMarket = newPos === 0;

  player.position = newPos;
  const landedSpace = state.data.board[newPos];

  logger.log(
    state.round,
    state.currentAge,
    'turn_move',
    player,
    'Movimiento',
    `${player.label} tira ${rollNotes.join(' | ')}: casilla ${prevPos + 1} -> casilla ${landedSpace.number} (${landedSpace.name}).`,
  );

  // Paso o caída exacta en Mercado de Hitos (Casilla 1)
  if (passedMarket || landedExactMarket) {
    resolveHitosMarket(state, player, rng, logger, {
      exactDiscount: landedExactMarket,
      sourceLabel: landedExactMarket ? 'Casilla 1 exacta' : 'Paso por Casilla 1',
    });
  }

  // Si cayó en Casilla 1, el efecto ya se resolvió arriba
  if (landedSpace.effect_code === 'market') return;

  // Resolver efecto de la casilla en la que cae
  resolveBoardSpaceEffect(state, player, landedSpace, rng, logger);
}

function resolveBoardSpaceEffect(
  state: GameState,
  player: PlayerState,
  space: GameState['data']['board'][number],
  rng: SeededRNG,
  logger: AuditLogger,
): void {
  const before = cloneResources(player.resources);

  if (space.type === 'exchange') {
    const pay = (space.params.pay as PartialResources) ?? {};
    const gain = (space.params.gain as PartialResources) ?? {};
    const planBCode = typeof space.params.plan_b === 'string' ? space.params.plan_b : undefined;

    const econBlocked =
      space.icon === 'economia' &&
      state.activeEvent?.effect_code === 'block_economy_exchanges_round' &&
      !player.roundFlags.ignoresCurrentEvent &&
      player.character.advantage.code !== 'immune_event_block_or_TL_loss';

    if (econBlocked) {
      const choice = chooseBoardExchangeOrPlanB(state, player, { D: 999 }, gain, planBCode);
      if (choice.mode === 'plan_b_draw') {
        if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.boardExchangeChoices.planBDraw += 1;
        const drawn = drawCards(state, player, 1, rng, logger, 'turn_board');
        logger.log(
          state.round,
          state.currentAge,
          'turn_board',
          player,
          `Casilla ${space.number}: ${space.name}`,
          `${player.label} (Caída de servidores bloquea intercambio) aplica Plan B y roba ${drawn} carta.`,
        );
      } else {
        if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.boardExchangeChoices.planBResource += 1;
        const resKey = choice.resource ?? 'D';
        const res = gainResource(state, player, resKey, 1, { chooseOverflow: chooseOverflowResources });
        const ovStr = Object.entries(res.overflowed)
          .map(([k, v]) => `+${v} ${k} desborde`)
          .join(', ');
        logger.log(
          state.round,
          state.currentAge,
          'turn_board',
          player,
          `Casilla ${space.number}: ${space.name}`,
          `${player.label} (Caída de servidores bloquea intercambio) aplica Plan B y gana +1 ${resKey}.${ovStr ? ` [${ovStr}]` : ''}`,
          logger.snapshotSingle(player, before),
        );
      }
      return;
    }

    const decision = chooseBoardExchangeOrPlanB(state, player, pay, gain, planBCode);

    if (decision.mode === 'exchange') {
      if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.boardExchangeChoices.exchange += 1;
      const effectivePay: PartialResources = { ...pay };
      let freeSfGym = false;
      if ((effectivePay.SF ?? 0) > 0 && hasHitoPassive(player, 'free_board_sf_cost')) {
        effectivePay.SF = 0;
        freeSfGym = true;
      }
      if ((effectivePay.D ?? 0) > 0 && isInflationActiveForPlayer(state, player)) {
        effectivePay.D = (effectivePay.D ?? 0) + 1;
      }
      if (decision.useRata && (effectivePay.D ?? 0) > 0) {
        player.roundFlags.amigoRataUsedThisRound = true;
        effectivePay.D = Math.max(0, (effectivePay.D ?? 0) - 1);
      }
      payCost(player, effectivePay);
      const res = applyResourceDelta(state, player, gain, {
        chooseOverflow: chooseOverflowResources,
        source: 'board',
      });
      const overflowStr = Object.entries(res.overflowed)
        .map(([k, v]) => `+${v} ${k} desborde`)
        .join(', ');
      const notes: string[] = [];
      if (decision.useRata) notes.push('El Amigo Rata ignora 1 D');
      if (freeSfGym) notes.push('Gimnasio al que sí vas evita coste SF');
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        `Casilla ${space.number}: ${space.name}`,
        `${player.label} realiza intercambio${notes.length > 0 ? ` (${notes.join('; ')})` : ''}.${overflowStr ? ` [${overflowStr}]` : ''}`,
        logger.snapshotSingle(player, before),
      );
    } else if (decision.mode === 'plan_b_draw') {
      if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.boardExchangeChoices.planBDraw += 1;
      const drawn = drawCards(state, player, 1, rng, logger, 'turn_board');
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        `Casilla ${space.number}: ${space.name}`,
        `${player.label} elige Plan B de casilla y roba ${drawn} carta.`,
      );
    } else {
      if (state.metrics.deepTelemetry) state.metrics.deepTelemetry.boardExchangeChoices.planBResource += 1;
      const resKey = decision.resource ?? 'D';
      const res = gainResource(state, player, resKey, 1, { chooseOverflow: chooseOverflowResources });
      const ovStr = Object.entries(res.overflowed)
        .map(([k, v]) => `+${v} ${k} desborde`)
        .join(', ');
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        `Casilla ${space.number}: ${space.name}`,
        `${player.label} elige Plan B de casilla y gana +1 ${resKey}.${ovStr ? ` [${ovStr}]` : ''}`,
        logger.snapshotSingle(player, before),
      );
    }
    return;
  }

  if (space.type === 'dice') {
    const roll = roll1d6WithReroll(
      state,
      player,
      rng,
      logger,
      'turn_board',
      space.name,
      (r) => {
        const out = lookupDiceRange(space.params, r);
        return !out || Object.values(out).some((v) => typeof v === 'number' && v < 0);
      },
    );
    const outcome = lookupDiceRange(space.params, roll) ?? {};
    const diceRes = applyResourceDelta(state, player, outcome, {
      chooseOverflow: chooseOverflowResources,
      source: 'board',
    });
    const overflowStr = Object.entries(diceRes.overflowed)
      .map(([k, v]) => `+${v} ${k} desborde`)
      .join(', ');
    logger.log(
      state.round,
      state.currentAge,
      'turn_board',
      player,
      `Casilla ${space.number}: ${space.name}`,
      `${player.label} tira 1d6 y saca ${roll}.${overflowStr ? ` [${overflowStr}]` : ''}`,
      logger.snapshotSingle(player, before),
    );
    return;
  }

  // Esquinas especiales
  if (space.effect_code === 'tax_hacienda') {
    // Gestor de confianza: inmune al pago de Hacienda y gana +1 D
    if (hasHitoPassive(player, 'immune_hacienda_and_gain_D')) {
      const bonusD = getHitoPassiveValue(player, 'immune_hacienda_and_gain_D', 'value') || 1;
      gainResource(state, player, 'D', bonusD, { chooseOverflow: chooseOverflowResources });
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 6: Hacienda (Gestor de confianza)',
        `${player.label} es inmune a Hacienda por [Gestor de confianza] y gana +${bonusD} D.`,
        logger.snapshotSingle(player, before),
      );
      return;
    }
    // Punto 1: Math.max(1, Math.floor(D / 5)) si D > 0; si D == 0, -1 SM
    const hasMoney = player.resources.D > 0;
    const inflationExtra = isInflationActiveForPlayer(state, player) ? 1 : 0;
    let taxD = hasMoney ? Math.max(1, Math.floor(player.resources.D / 5)) + inflationExtra : 0;

    let rataUsed = false;
    if (hasMoney && taxD > 0 && canUseAmigoRata(player)) {
      player.roundFlags.amigoRataUsedThisRound = true;
      taxD = Math.max(0, taxD - 1);
      rataUsed = true;
    }

    if (hasMoney && taxD === 0 && rataUsed) {
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 6: Hacienda',
        `${player.label} usa El Amigo Rata e ignora el pago de 1 D de Hacienda.`,
      );
      return;
    }

    if (!hasMoney) {
      loseResource(player, 'SM', 1);
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 6: Hacienda',
        `${player.label} tiene 0 D y pierde 1 SM por Hacienda.`,
        logger.snapshotSingle(player, before),
      );
      return;
    }

    const chosen = choosePaymentOption(state, player, [{ D: taxD }, { SM: 1 }]);
    if ((chosen.D ?? 0) > 0) {
      loseResource(player, 'D', chosen.D!);
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 6: Hacienda',
        `${player.label} paga ${chosen.D} D a Hacienda${rataUsed ? ' (tras -1 D de El Amigo Rata)' : ''}.`,
        logger.snapshotSingle(player, before),
      );
    } else {
      loseResource(player, 'SM', chosen.SM ?? 1);
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 6: Hacienda',
        `${player.label} evita pagar en Dinero a Hacienda y pierde 1 SM.`,
        logger.snapshotSingle(player, before),
      );
    }
    return;
  }

  if (space.effect_code === 'crisis_40') {
    const maxSwaps = Number(space.params.swap_1_to_1_max ?? 2);
    const altDraw = Number(space.params.alt_draw ?? 2);
    const w = getResourceWeights(state, player);

    // Calcular ganancia neta de cambiar hasta 2 recursos normales 1:1
    const sortedAsc = [...NORMAL_RESOURCES].sort((a, b) => w[a] - w[b]);
    const lowestW = sortedAsc[0];
    const highestW = sortedAsc[2];
    const spread = w[highestW] - w[lowestW];
    const canSwapCount = Math.min(maxSwaps, player.resources[lowestW]);

    if (canSwapCount > 0 && spread * canSwapCount > (state.round <= 6 ? 1.5 : 0.4)) {
      player.resources[lowestW] -= canSwapCount;
      player.resources[highestW] += canSwapCount;
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 11: Crisis de los 40',
        `${player.label} cambia ${canSwapCount} ${lowestW} por ${canSwapCount} ${highestW} (1:1).`,
        logger.snapshotSingle(player, before),
      );
    } else {
      const drawn = drawCards(state, player, altDraw, rng, logger, 'turn_board');
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 11: Crisis de los 40',
        `${player.label} elige robar ${drawn} cartas.`,
      );
    }
    return;
  }

  if (space.effect_code === 'loteria') {
    const baseCostD = Number((space.params.cost as PartialResources | undefined)?.D ?? 1);
    const inflationExtra = isInflationActiveForPlayer(state, player) ? 1 : 0;
    let costD = baseCostD + inflationExtra;
    const w = getResourceWeights(state, player);
    const skipGain = (space.params.skip_gain as PartialResources) ?? { SM: 1 };

    let useRata = false;
    if (canUseAmigoRata(player) && costD >= 1) {
      useRata = true;
      costD = Math.max(0, costD - 1);
    }

    // Valor esperado de jugar: (2/6)*2D + (1/6)*4D - costD*wD = (4/3)*wD - costD*wD
    const playEV = (4 / 3) * w.D - costD * w.D;
    const skipVal = scoreSimpleSkip(skipGain, w);

    if (player.resources.D >= costD && (useRata || playEV > skipVal)) {
      if (useRata) player.roundFlags.amigoRataUsedThisRound = true;
      if (costD > 0) loseResource(player, 'D', costD);
      const roll = roll1d6WithReroll(
        state,
        player,
        rng,
        logger,
        'turn_board',
        'Lotería de Navidad',
        (r) => r <= 3,
      );
      const prize = lookupDiceRange(space.params, roll) ?? {};
      applyResourceDelta(state, player, prize, {
        chooseOverflow: chooseOverflowResources,
        source: 'board',
      });
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 16: Lotería de Navidad',
        `${player.label} juega a la Lotería${useRata ? ' (El Amigo Rata ignora 1 D)' : ` (paga ${costD} D)`} y saca ${roll}.`,
        logger.snapshotSingle(player, before),
      );
    } else {
      applyResourceDelta(state, player, skipGain, {
        chooseOverflow: chooseOverflowResources,
        source: 'board',
      });
      logger.log(
        state.round,
        state.currentAge,
        'turn_board',
        player,
        'Casilla 16: Lotería de Navidad',
        `${player.label} no juega a la Lotería y gana +1 SM.`,
        logger.snapshotSingle(player, before),
      );
    }
  }
}

function scoreSimpleSkip(gain: PartialResources, w: Record<'D' | 'TL' | 'SM' | 'SF', number>): number {
  let s = 0;
  for (const [k, v] of Object.entries(gain)) {
    if (v) s += v * w[k as 'D' | 'TL' | 'SM' | 'SF'];
  }
  return s;
}
