// @vitest-environment node
// Contra la foto real (data/programas): lo que se comprueba es el contrato con el asistente (citas
// literales, el mismo trato para todos los partidos, programas enteros), no las cifras de la foto.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buscarProgramas,
  indiceElecciones,
  leerPrograma,
  queDice,
  verChoque,
  verExtracto,
  verPartidos,
} from './programas';

const E = 'generales-2026-11';
const foto = JSON.parse(
  readFileSync(new URL(`../data/programas/${E}.json`, import.meta.url), 'utf8'),
) as {
  extractos: [string, string, number][];
  choques: unknown[];
  partidos: { candidaturas: { id: string; congreso?: string }[] }[];
};
const conPrograma = async () =>
  (await indiceElecciones(E)).partidos.filter((p) => p.programa !== undefined);

// La misma normalización con la que Programas 29N valida que cada cita sea literal.
const plano = (t: string) =>
  t
    .replaceAll(/[*_]/g, '')
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/[“”]/g, '"')
    .replaceAll(/\s+/g, ' ')
    .trim();

describe('Programas electorales', () => {
  // La foto pesa 7 MB: en vitest leerla y validarla pasa de los 5 s de una prueba, y con la máquina
  // cargada puede llegar a medio minuto.
  beforeAll(() => indiceElecciones(E), 120_000);

  it('quotes every stance literally from its extract', async () => {
    const { choques } = await indiceElecciones(E);
    const partidos = await conPrograma();
    let citas = 0;
    // Partido a partido, para que el presupuesto de la respuesta no deje ninguna cita fuera.
    for (const { id } of choques)
      for (const p of partidos) {
        const { posiciones } = await verChoque(E, id, [p.id], 50);
        for (const pos of posiciones)
          for (const g of pos.partidos) {
            expect(g.citas.length).toBe(g.total);
            for (const c of g.citas) {
              const { texto } = await verExtracto(E, c.extracto);
              expect(plano(texto)).toContain(plano(c.texto));
              citas++;
            }
          }
      }
    expect(citas).toBe(foto.choques.length);
  }, 30_000);

  it('reads every programme whole, once and in order', async () => {
    for (const { id } of await conPrograma()) {
      const ids: string[] = [];
      let desde: number | null | undefined;
      do {
        const tramo = await leerPrograma(E, id, desde ?? undefined, 8000);
        ids.push(...tramo.ids);
        desde = tramo.siguiente;
      } while (desde !== null);
      const esperados = foto.extractos
        .filter(([, partido]) => partido === id)
        .sort((a, b) => a[2] - b[2])
        .map(([x]) => x);
      expect(ids).toEqual(esperados);
    }
    await expect(leerPrograma(E, 'pp', 99_999, 3000)).rejects.toThrow(/fuera/);
  }, 30_000);

  it('gives every party the same share and keeps answers small enough for the assistant', async () => {
    const r = await queDice(E, 'rural-agro', undefined, true, 50);
    expect(r.partidos.length).toBeGreaterThan(15);
    for (const p of r.partidos) expect(p.extractos.length).toBe(Math.min(r.por_partido, p.total));
    expect(r.por_partido).toBeLessThan(50);
    expect(r.aviso).toMatch(/por partido/);
    // Lo que llega de verdad: el JSON entero, con fichas, enlaces y sangría. Los casos más grandes
    // de la foto.
    const respuestas = [
      r,
      await queDice(E, 'rural-agro', undefined, false, 3),
      await queDice(E, 'vivienda-publica', undefined, false, 3),
      await queDice(E, 'trab-pensiones', undefined, true, 50),
      await buscarProgramas(E, 'vivienda', undefined, undefined, 50),
      await buscarProgramas(E, 'derechos', undefined, undefined, 50),
      await verChoque(E, 'eje-irpf', undefined, 50),
      await verChoque(E, 'eje-violencia-genero', undefined, 50),
      await indiceElecciones(E),
      await leerPrograma(E, 'fa', undefined, 8000),
      await verPartidos(
        E,
        (await indiceElecciones(E)).partidos.slice(0, 10).map((p) => p.id),
      ),
    ];
    for (const x of respuestas)
      expect(JSON.stringify(x, null, 2).length).toBeLessThanOrEqual(60_000);
  }, 30_000);

  it('says which parties have nothing on a subtopic or a question, without calling it opposition', async () => {
    const r = await queDice(E, 'vivienda-alquiler', ['pp', 'ixlg'], false, 3);
    expect(r.partidos_sin_extractos?.nota).toMatch(/buscar_programas/);
    const c = await verChoque(E, 'eje-irpf', undefined, 3);
    expect(c.sin_postura_marcada?.nota).toMatch(/No significa que esté en contra/);
    const b = await buscarProgramas(E, 'irpf', ['pp', 'ixlg'], undefined, 1);
    expect(b.partidos.map((p) => p.partido)).toEqual(['pp']);
    expect(b.partidos_sin_resultados?.partidos).toEqual(['ixlg']);
  });

  it('prefers an exact subtopic or question over one that only contains it', async () => {
    expect((await queDice(E, 'Cultura', undefined, false, 1)).subtema.id).toBe('cultura');
    expect((await queDice(E, 'Vivienda-Alquiler', undefined, false, 1)).subtema.id).toBe(
      'vivienda-alquiler',
    );
    // Un trozo vale también por el id: «Alquiler» está entre los de vivienda.
    await expect(queDice(E, 'vivienda', undefined, false, 1)).rejects.toThrow(
      /Casan con «vivienda» \d+ subtemas: .*vivienda-alquiler/,
    );
    expect((await verChoque(E, 'EJE-IRPF', undefined, 1)).pregunta).toMatch(/IRPF/);
  });

  it('finds Catalan and Galician programmes through their Spanish translation', async () => {
    const r = await buscarProgramas(E, 'vivienda', ['erc', 'bng'], undefined, 50);
    const solo = r.partidos
      .flatMap((p) => p.extractos)
      .filter((e) => !/vivienda/i.test(e.texto) && !/vivienda/i.test(e.programas29n.titular));
    expect(new Set(solo.map((e) => e.partido))).toEqual(new Set(['erc', 'bng']));
  });

  it('matches whole words from their start', async () => {
    const r = await buscarProgramas(E, 'iva', undefined, undefined, 50);
    for (const e of r.partidos.flatMap((p) => p.extractos)) {
      const t = `${e.texto} ${e.texto_es ?? ''} ${e.programas29n.titular}`
        .normalize('NFD')
        .replaceAll(/\p{M}/gu, '');
      expect(t).toMatch(/(^|[^\p{L}\p{N}])iva/iu);
    }
  });

  it('resolves parties by id before looking inside long names', async () => {
    const nombres = async (escrito: string) =>
      (await queDice(E, 'vivienda-alquiler', [escrito], false, 1)).partidos.map((p) => p.partido);
    for (const id of ['fa', 'fe', 'comuns', 'adelante']) {
      const r = await queDice(E, 'pres-diagnostico', [id], false, 1);
      expect([
        ...r.partidos.map((p) => p.partido),
        ...(r.partidos_sin_extractos?.partidos ?? []),
      ]).toEqual([id]);
    }
    expect(await nombres('Partido Popular')).toEqual(['pp']);
    await expect(nombres('Partido')).rejects.toThrow(/varios partidos/);
  });

  it('lists every official candidacy once, under its programme, ordered by seats', async () => {
    const ids = foto.partidos.flatMap((p) => p.candidaturas.map((c) => c.id));
    expect(new Set(ids).size).toBe(ids.length);
    const { partidos } = await indiceElecciones(E);
    // Sin lista en una cámara no saca nada, pero no se publica como cero.
    const clave = (p: (typeof partidos)[number]) => [p.diputados ?? 0, p.senadores ?? 0];
    for (let i = 1; i < partidos.length; i++) {
      const [a, b] = [clave(partidos[i - 1]!), clave(partidos[i]!)];
      expect(a[0]! > b[0]! || (a[0] === b[0] && a[1]! >= b[1]!)).toBe(true);
    }
    const soloSenado = foto.partidos.find((p) => p.candidaturas.every((c) => !c.congreso));
    expect(soloSenado).toMatchObject({ diputados: null, votos: null });
    // El PSC lleva el programa del PSOE; Comuns, el suyo, aunque Interior lo sume con el Frente Amplio.
    const [psoe, comuns] = (await verPartidos(E, ['PSC', 'Comuns'])).partidos;
    expect(psoe?.id).toBe('psoe');
    expect(psoe?.candidaturas.map((c) => c.id)).toContain('psc');
    expect(comuns?.id).toBe('comuns');
    expect(comuns?.familia).toContain('fa');
    // Una coalición fuera de la familia sale con sus socios del BOE.
    const arames = partidos.find((p) => p.id === 'arames');
    expect(arames?.socios).toContain('FRONT AMPLI');
  });

  it('says a candidacy has no programme instead of lending it a partner’s', async () => {
    const r = await queDice(E, 'vivienda-alquiler', ['pp', 'upn-pp'], false, 1);
    expect(r.partidos.map((p) => p.partido)).toEqual(['pp']);
    expect(r.sin_programa?.partidos.map((p) => p.partido)).toEqual(['upn-pp']);
    expect(r.sin_programa?.partidos[0]?.socios).toEqual(['UPN', 'PP']);
    await expect(leerPrograma(E, 'upn-pp', undefined, 3000)).rejects.toThrow(/no tiene programa/);
    expect(
      (await queDice(E, 'vivienda-alquiler', undefined, false, 1)).sin_programa,
    ).toBeUndefined();
  });

  it('links a page only when the extract has one', async () => {
    expect((await verExtracto(E, 'pfac-0048')).url_pdf).not.toContain('#page=');
    expect((await verExtracto(E, 'pp-0001')).url_pdf).toMatch(/#page=3$/);
    // En la web en su idioma: la de castellano enseña la traducción.
    expect((await verExtracto(E, 'erc-0083')).url_web).toMatch(/\/ca\/#\/e\/erc-0083$/);
    await expect(verExtracto(E, 'pp-99999')).rejects.toThrow(/No hay extracto/);
  });
});
