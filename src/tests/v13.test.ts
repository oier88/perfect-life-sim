import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveHitosMarket } from '../engine/board';
import { playSingleCard } from '../engine/cards';
import { resolveSystemPhase } from '../engine/events';
import { evaluatePlayerScore } from '../engine/scoring';
import { validateGameData } from '../engine/validator';
import {
  chooseOverflowResources,
  choosePrimoLejano,
  chooseShieldForThreat,
  computeEffectiveHitoCost,
} from '../engine/bot';
import type { ReactionContext } from '../engine/reactions';
import { createTestState, giveHito, loadV131GameData, loadV132GameData, makeCardInstance } from './helpers';

describe('Reglas y 4 nuevos Hitos de Perfect Life v1.3', () => {
  it('impone el tope de 4 Hitos por jugador (en Mercado y en Chollo en Wallapop -> +1 D)', () => {
    const { state, rng, logger } = createTestState(
      2,
      'cap-4-hitos',
      ['tradicional', 'coach_linkedin'],
      ['coleccionista', 'rentista'],
    );
    const p0 = state.players[0];
    p0.resources = { D: 15, TL: 15, SM: 15, SF: 10 };

    // Ya tiene 4 Hitos
    giveHito(state.data, p0, 'perro_adoptado');
    giveHito(state.data, p0, 'huerto_urbano');
    giveHito(state.data, p0, 'teletrabajo');
    giveHito(state.data, p0, 'robot_aspirador');
    expect(p0.hitos).toHaveLength(4);

    // En Mercado no puede comprar un 5º Hito
    const extraHito = state.data.hitos.find((h) => h.id === 'gestor_confianza')!;
    state.hitosMarket = [extraHito];
    const bought = resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: true,
      sourceLabel: 'Casilla 1 exacta',
    });
    expect(bought).toBe(0);
    expect(p0.hitos).toHaveLength(4);

    // Con Chollo en Wallapop estando en 4 Hitos, aplica +1 D en lugar de comprar
    const wallapop = makeCardInstance(state.data, 'chollo_wallapop', 'w1');
    p0.hand = [wallapop];
    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };
    playSingleCard(state, p0, wallapop, rng, logger, ctx);
    expect(p0.hitos).toHaveLength(4);
    expect(p0.resources.D).toBe(16); // +1 D alternativo
  });

  it('limita a máximo 2 Hitos por visita al Mercado (descuento -1 solo al primero en caída exacta)', () => {
    const { state, rng, logger } = createTestState(
      2,
      'max-2-visit',
      ['tradicional', 'coach_linkedin'],
      ['coleccionista', 'rentista'],
    );
    const p0 = state.players[0];
    p0.resources = { D: 15, TL: 15, SM: 15, SF: 10 };

    state.hitosMarket = [
      state.data.hitos.find((h) => h.id === 'perro_adoptado')!,
      state.data.hitos.find((h) => h.id === 'teletrabajo')!,
      state.data.hitos.find((h) => h.id === 'gestor_confianza')!,
    ];
    state.hitosDeck = [state.data.hitos.find((h) => h.id === 'robot_aspirador')!];

    const bought = resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: true,
      sourceLabel: 'Casilla 1 exacta',
    });

    expect(bought).toBe(2);
    expect(p0.hitos).toHaveLength(2);
    const marketLogs = logger.entries.filter((e) => e.phase === 'turn_market');
    expect(marketLogs).toHaveLength(2);
    expect(marketLogs[0].action).toBe('Compra de Hito (Casilla 1 exacta (-1))');
    expect(marketLogs[1].action).toBe('Compra de Hito (Casilla 1 exacta)');
  });

  it('Certificado digital: +1 SM al comprar y +1 D una vez por turno al jugar carta de Contratos', () => {
    const { state, rng, logger } = createTestState(
      2,
      'certificado-test',
      ['tradicional', 'coach_linkedin'],
      ['rentista', 'paz_interior'],
    );
    const [p0, p1] = state.players;
    p0.resources = { D: 5, TL: 5, SM: 3, SF: 10 };
    p1.resources = { D: 5, TL: 5, SM: 5, SF: 10 };

    const cert = state.data.hitos.find((h) => h.id === 'certificado_digital')!; // cost: 1D, 2TL; on_buy: +1SM
    state.hitosMarket = [cert];
    state.hitosDeck = [];
    resolveHitosMarket(state, p0, rng, logger, { exactDiscount: false, sourceLabel: 'Mercado' });
    expect(p0.resources.SM).toBe(4); // 3 + 1
    expect(p0.resources.D).toBe(4); // 5 - 1

    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    // 1. Juega un Pacto (Contratos) aceptado -> dispara Certificado digital (+1 D)
    const startup = makeCardInstance(state.data, 'startup_garaje', 'st1'); // entry TL+SM
    const abogado = makeCardInstance(state.data, 'abogado_picapleitos', 'ab1'); // Plan B: +1 D
    p0.hand = [startup, abogado];
    state.round = 2;

    playSingleCard(state, p0, startup, rng, logger, ctx);
    expect(p0.resources.D).toBe(5); // 4 + 1 por Certificado digital

    // 2. Segunda carta de Contratos en el mismo turno (Abogado Plan B: +1 D propio, pero Certificado ya usado este turno)
    playSingleCard(state, p0, abogado, rng, logger, ctx);
    expect(p0.resources.D).toBe(6); // Solo +1 D del Plan B de Abogado, NO +2 D
  });

  it('Vecino que te recoge los paquetes: +1 TL al comprar, sin auto-robo, y roba 1 carta en compra posterior (máx. 1/ronda)', () => {
    const { state, rng, logger } = createTestState(
      2,
      'vecino-paquetes-test',
      ['tradicional', 'coach_linkedin'],
      ['coleccionista', 'rentista'],
    );
    const p0 = state.players[0];
    p0.resources = { D: 15, TL: 15, SM: 15, SF: 10 };
    p0.hand = [];

    // 1. Comprar Vecino que te recoge los paquetes NO dispara su propio robo
    const vecino = state.data.hitos.find((h) => h.id === 'vecino_paquetes')!; // cost: 1D, 2SM; on_buy: +1TL
    state.hitosMarket = [vecino];
    state.hitosDeck = [];
    resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: false,
      maxPurchases: 1,
      sourceLabel: 'Mercado',
    });
    expect(p0.resources.TL).toBe(16);
    expect(p0.hand).toHaveLength(0);

    // 2. Comprar 2 Hitos posteriores en la misma ronda -> roba exactamente 1 carta (máx 1/ronda)
    state.hitosMarket = [
      state.data.hitos.find((h) => h.id === 'huerto_urbano')!,
      state.data.hitos.find((h) => h.id === 'gestor_confianza')!,
    ];
    const bought2 = resolveHitosMarket(state, p0, rng, logger, {
      exactDiscount: false,
      sourceLabel: 'Mercado',
    });
    expect(bought2).toBe(2);
    expect(p0.hand).toHaveLength(1);
    expect(p0.roundFlags.vecinoPaquetesUsedThisRound).toBe(true);
  });

  it('Hipoteca a tipo fijo: [Hogar], inmune a Inflación galopante (logueado) y -1 acumulable a cualquier Hito posterior', () => {
    const { state, rng, logger } = createTestState(
      2,
      'hipoteca-test',
      ['tradicional', 'coach_linkedin'],
      ['senor_casa', 'rentista'],
    );
    const p0 = state.players[0];
    p0.resources = { D: 5, TL: 5, SM: 5, SF: 10 };

    // Comprar Hipoteca a tipo fijo (+1 SM, etiqueta hogar)
    const hipoteca = state.data.hitos.find((h) => h.id === 'hipoteca_tipo_fijo')!;
    expect(hipoteca.tags).toContain('hogar');
    giveHito(state.data, p0, 'hipoteca_tipo_fijo');

    // Revelar Inflación galopante en Fase 1 -> log explícito de inmunidad y sin gastar escudo
    const inflacion = state.data.system_events.find((e) => e.id === 'inflacion')!;
    p0.hand = [makeCardInstance(state.data, 'dinero_en_b', 'db1')];
    state.round = 2;
    state.eventDeck = [inflacion];
    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };
    resolveSystemPhase(state, rng, logger, ctx);

    expect(p0.hand).toHaveLength(1); // No gastó Dinero en B
    expect(
      logger.entries.some(
        (e) =>
          e.actorId === p0.id &&
          e.detail.includes('inmune a Inflación galopante por [Hipoteca a tipo fijo]'),
      ),
    ).toBe(true);

    // Coste de Perro adoptado [Hogar] (1D, 2TL) para El Tradicional (-1 Hogar) + Hipoteca (-1 cualquier Hito) + Casilla 1 exacta (-1):
    // 3 descuentos sobre 3 fichas -> coste total 0, y SIN +1 D de Inflación galopante
    const perro = state.data.hitos.find((h) => h.id === 'perro_adoptado')!;
    const computed = computeEffectiveHitoCost(state, p0, perro, true);
    expect(computed.affordable).toBe(true);
    expect(computed.cost).toEqual({ D: 0, TL: 0, SM: 0 });
  });

  it('Aprobar las oposiciones: +2 D al comprar y +1 D al inicio de cada ronda de envejecimiento [2, 4, 6, 8]', () => {
    const { state, rng, logger } = createTestState(
      2,
      'oposiciones-test',
      ['tradicional', 'coach_linkedin'],
      ['rentista', 'paz_interior'],
    );
    const p0 = state.players[0];
    p0.resources = { D: 2, TL: 4, SM: 4, SF: 10 };

    const opo = state.data.hitos.find((h) => h.id === 'aprobar_oposiciones')!; // cost: 2TL, 2SM; on_buy: +2D
    state.hitosMarket = [opo];
    state.hitosDeck = [];
    resolveHitosMarket(state, p0, rng, logger, { exactDiscount: false, sourceLabel: 'Mercado' });
    expect(p0.resources.D).toBe(4); // 2 + 2

    state.eventDeck = []; // Aislar envejecimiento
    const ctx: ReactionContext = {
      state,
      logger,
      chooseOverflow: chooseOverflowResources,
      chooseShieldForThreat,
      choosePrimoLejano,
    };

    // Ronda 2 (envejecimiento): -1 SF y +1 D por Aprobar las oposiciones
    state.round = 2;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.SF).toBe(9);
    expect(p0.resources.D).toBe(5);

    // Ronda 3 (NO envejecimiento): no otorga +1 D
    state.round = 3;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.D).toBe(5);

    // Ronda 4 (envejecimiento): -1 SF y +1 D
    state.round = 4;
    resolveSystemPhase(state, rng, logger, ctx);
    expect(p0.resources.SF).toBe(8);
    expect(p0.resources.D).toBe(6);
  });

  it('Coleccionista de Logros (min_hitos_tiered): 0 pts con 2 Hitos, +4 pts con 3 Hitos y +7 pts al llegar al tope de 4 Hitos', () => {
    const { state } = createTestState(
      2,
      'coleccionista-tiered',
      ['tradicional', 'coach_linkedin'],
      ['coleccionista', 'rentista'],
    );
    const report = validateGameData(state.data);
    expect(report.valid).toBe(true);
    expect(report.errors).toHaveLength(0);

    const p0 = state.players[0];
    p0.resources = { D: 3, TL: 3, SM: 3, SF: 8 };

    // 2 Hitos -> objetivo no cumplido (0 pts)
    giveHito(state.data, p0, 'perro_adoptado');
    giveHito(state.data, p0, 'huerto_urbano');
    const ev2 = evaluatePlayerScore(state, p0, p0.resources, state.pacts);
    expect(ev2.objectiveMet).toBe(false);
    expect(ev2.objectiveBonusPoints).toBe(0);

    // 3 Hitos -> tramo 1 (+4 pts)
    giveHito(state.data, p0, 'teletrabajo');
    const ev3 = evaluatePlayerScore(state, p0, p0.resources, state.pacts);
    expect(ev3.objectiveMet).toBe(true);
    expect(ev3.objectiveBonusPoints).toBe(4);

    // 4 Hitos (tope) -> tramo 2 (+7 pts)
    giveHito(state.data, p0, 'robot_aspirador');
    const ev4 = evaluatePlayerScore(state, p0, p0.resources, state.pacts);
    expect(ev4.objectiveMet).toBe(true);
    expect(ev4.objectiveBonusPoints).toBe(7);
  });

  it('v1.3.1: El Coach de LinkedIn empieza con 5 cartas (límite 6), el resto con 4 (retrocompatible con v1.2)', () => {
    const { state } = createTestState(
      2,
      'coach-hand-5',
      ['coach_linkedin', 'tradicional'],
      ['rentista', 'paz_interior'],
      'v13',
    );
    expect(state.players[0].hand).toHaveLength(5);
    expect(state.players[1].hand).toHaveLength(4);

    // En v1.2 mantiene 4 cartas iniciales
    const v12 = createTestState(
      2,
      'coach-hand-4-v12',
      ['coach_linkedin', 'tradicional'],
      ['rentista', 'paz_interior'],
      'v12',
    );
    expect(v12.state.players[0].hand).toHaveLength(4);
  });

  it('v1.3.1: La Perroflauta tiene max_D = 0 (solo roba 2 si D = 0) y en v1.2 conserva max_D = 1', () => {
    const v13 = createTestState(2, 'perro-d0', ['perroflauta', 'tradicional'], undefined, 'v13');
    expect(v13.state.players[0].character.advantage.max_D).toBe(0);

    const v12 = createTestState(2, 'perro-d1', ['perroflauta', 'tradicional'], undefined, 'v12');
    expect(v12.state.players[0].character.advantage.max_D).toBe(1);
  });

  it('v1.3.1: Señor/a de su Casa (min_hogar_hitos_tiered) otorga 0 pts con 0 [Hogar], +3 con 1 y +6 con 2+', () => {
    const { state } = createTestState(
      2,
      'senor-casa-tiered',
      ['tradicional', 'coach_linkedin'],
      ['senor_casa', 'rentista'],
      'v13',
    );
    const p0 = state.players[0];
    p0.resources = { D: 4, TL: 4, SM: 4, SF: 8 };

    // 0 Hogar -> 0 pts
    const ev0 = evaluatePlayerScore(state, p0, p0.resources, state.pacts);
    expect(ev0.objectiveMet).toBe(false);
    expect(ev0.objectiveBonusPoints).toBe(0);

    // 1 Hogar -> +3 pts
    giveHito(state.data, p0, 'perro_adoptado');
    const ev1 = evaluatePlayerScore(state, p0, p0.resources, state.pacts);
    expect(ev1.objectiveMet).toBe(true);
    expect(ev1.objectiveBonusPoints).toBe(3);

    // 2 Hogar -> +6 pts
    giveHito(state.data, p0, 'hipoteca_tipo_fijo');
    const ev2 = evaluatePlayerScore(state, p0, p0.resources, state.pacts);
    expect(ev2.objectiveMet).toBe(true);
    expect(ev2.objectiveBonusPoints).toBe(6);
  });

  it('v1.3.2: aplica exactamente los ajustes de Hitos, renombrados cosméticos y alinea 100% con card_texts_v1.3.2.json', () => {
    const data = loadV132GameData();
    const report = validateGameData(data);
    expect(report.valid).toBe(true);
    expect(report.errors).toHaveLength(0);
    expect(data.meta.version).toBe('1.3.2');

    // Retrocompatibilidad con v1.3.1 intacta
    const v131 = loadV131GameData();
    expect(v131.meta.version).toBe('1.3.1');
    expect(validateGameData(v131).valid).toBe(true);

    // 7 ajustes en Hitos
    expect(data.hitos.find((h) => h.id === 'amigos_sanos')!.cost).toEqual({ D: 2, TL: 1 });
    expect(data.hitos.find((h) => h.id === 'teletrabajo')!.cost).toEqual({ D: 2, SM: 1 });
    expect(data.hitos.find((h) => h.id === 'gestor_confianza')!.cost).toEqual({ TL: 1, SM: 2 });
    const furgo = data.hitos.find((h) => h.id === 'furgoneta_camper')!;
    expect(furgo.name).toBe('Furgoneta camperizada');
    expect(furgo.on_buy).toEqual({ SM: 2 });
    const negocio = data.hitos.find((h) => h.id === 'negocio_propio')!;
    expect(negocio.name).toBe('Negocio propio');
    expect(negocio.cost).toEqual({ TL: 2, SM: 2 });
    expect(data.hitos.find((h) => h.id === 'fondo_indexado')!.name).toBe('Fondo indexado');
    expect(data.hitos.find((h) => h.id === 'coche_familiar')!.name).toBe('Coche familiar');

    // Renombrados cosméticos (sin tocar id ni effect_code)
    expect(data.secret_dreams.find((d) => d.id === 'bohemio_feliz')!.name).toBe('Bohemio');
    expect(data.secret_dreams.find((d) => d.id === 'vida_en_pareja')!.name).toBe('Compartir es vivir');
    const huelga = data.system_events.find((e) => e.id === 'huelga_transporte')!;
    expect(huelga.name).toBe('Calle cortada por obras');
    expect(huelga.effect_code).toBe('move_1d6_unless_pay_1_D_or_TL');
    expect(data.main_deck.find((c) => c.id === 'cena_escote')!.name).toBe('Cena a escote');
    expect(data.main_deck.find((c) => c.id === 'dinero_en_b')!.name).toBe('Dinero en B');
    expect(data.main_deck.find((c) => c.id === 'comida_padres_tapers')!.name).toBe('Comida en casa de los padres');

    // Alineación 100% con card_texts_v1.3.2.json
    const textsPath = resolve(process.cwd(), 'public/card_texts_v1.3.2.json');
    const cardTexts = JSON.parse(readFileSync(textsPath, 'utf-8')) as {
      meta: { version: string; unique_cards: number; physical_cards: number };
      characters: Record<string, { name: string }>;
      secret_dreams: Record<string, { name: string }>;
      hitos: Record<string, { name: string }>;
      system_events: Record<string, { name: string }>;
      main_deck: Record<string, { name: string }>;
    };
    expect(cardTexts.meta.version).toBe('1.3.2');
    for (const c of data.characters) expect(cardTexts.characters[c.id]?.name).toBe(c.name);
    for (const d of data.secret_dreams) expect(cardTexts.secret_dreams[d.id]?.name).toBe(d.name);
    for (const h of data.hitos) expect(cardTexts.hitos[h.id]?.name).toBe(h.name);
    for (const e of data.system_events) expect(cardTexts.system_events[e.id]?.name).toBe(e.name);
    for (const k of data.main_deck) expect(cardTexts.main_deck[k.id]?.name).toBe(k.name);
  });
});
