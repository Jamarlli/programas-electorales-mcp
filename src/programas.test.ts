// @vitest-environment node
// Contra la foto real (data/programas): lo que se comprueba es el contrato con el asistente (citas
// literales, el mismo trato para todos los partidos, programas enteros), no las cifras de la foto.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buscarProgramas,
  createProgramasMcp,
  indiceElecciones,
  leerPrograma,
  queDice,
  verChoque,
  verExtracto,
  verPartidos,
  verResultados,
} from './programas';

const E = 'generales-2026-11';
const E23 = 'generales-2023-07';
const E19 = 'generales-2019-11';
type Eleccion = typeof E | typeof E23 | typeof E19;
const lee = (e: Eleccion) =>
  JSON.parse(
    readFileSync(new URL(`../data/programas/${e}.json`, import.meta.url), 'utf8'),
  ) as {
    extractos: [string, string, number][];
    choques: unknown[];
    partidos: {
      id: string;
      otros_programas?: { id: string }[];
      candidaturas: { id: string; congreso?: string }[];
    }[];
  };
const foto = lee(E);
const conPrograma = async (e: Eleccion) =>
  (await indiceElecciones(e)).partidos.filter((p) => p.programa !== undefined);

/** Una llamada como la de un cliente MCP, con la validación de la entrada. */
async function llama(herramienta: string, argumentos: Record<string, unknown>) {
  const respuesta = await createProgramasMcp().fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: herramienta, arguments: argumentos },
      }),
    }),
  );
  return respuesta.text();
}

// La misma normalización con la que se valida al exportar que cada cita sea literal.
const plano = (t: string) =>
  t
    .replaceAll(/[*_]/g, '')
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/[“”]/g, '"')
    .replaceAll(/\s+/g, ' ')
    .trim();

describe('Programas electorales', () => {
  // Cada foto pesa unos 7 MB: en vitest leerla y validarla pasa de los 5 s de una prueba, y con la máquina
  // cargada puede llegar a medio minuto.
  beforeAll(async () => {
    await indiceElecciones(E);
    await indiceElecciones(E23);
    await indiceElecciones(E19);
  }, 240_000);

  it.each([E, E23, E19] as const)('quotes every stance literally from its extract (%s)', async (e) => {
    const { choques } = await indiceElecciones(e);
    const partidos = await conPrograma(e);
    let citas = 0;
    // Partido a partido, para que el presupuesto de la respuesta no deje ninguna cita fuera.
    for (const { id } of choques)
      for (const p of partidos) {
        const { posiciones } = await verChoque(e, id, [p.id], 50);
        for (const pos of posiciones)
          for (const g of pos.partidos) {
            expect(g.citas.length).toBe(g.total);
            for (const c of g.citas) {
              const { texto } = await verExtracto(e, c.extracto);
              expect(plano(texto)).toContain(plano(c.texto));
              citas++;
            }
          }
      }
    expect(citas).toBe(lee(e).choques.length);
  }, 30_000);

  it.each([E, E23, E19] as const)('reads every programme whole, once and in order (%s)', async (e) => {
    const { extractos, partidos } = lee(e);
    for (const { id } of await conPrograma(e)) {
      const ids: string[] = [];
      let desde: number | null | undefined;
      do {
        const tramo = await leerPrograma(e, id, desde ?? undefined, 8000);
        ids.push(...tramo.ids);
        desde = tramo.siguiente;
      } while (desde !== null);
      // El programa del partido y, detrás, los que lo completan.
      const otros = partidos.find((p) => p.id === id)?.otros_programas ?? [];
      const esperados = [id, ...otros.map((x) => x.id)].flatMap((programa) =>
        extractos
          .filter(([, x]) => x === programa)
          .sort((a, b) => a[2] - b[2])
          .map(([x]) => x),
      );
      expect(ids).toEqual(esperados);
    }
    await expect(leerPrograma(e, 'pp', 99_999, 3000)).rejects.toThrow(/fuera/);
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
      await indiceElecciones(E23),
      await indiceElecciones(E19),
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
      .filter((e) => !/vivienda/i.test(e.texto) && !/vivienda/i.test(e.clasificacion_ia.titular));
    expect(new Set(solo.map((e) => e.partido))).toEqual(new Set(['erc', 'bng']));
  });

  it('matches whole words from their start', async () => {
    const r = await buscarProgramas(E, 'iva', undefined, undefined, 50);
    for (const e of r.partidos.flatMap((p) => p.extractos)) {
      const t = `${e.texto} ${e.texto_es ?? ''} ${e.clasificacion_ia.titular}`
        .normalize('NFD')
        .replaceAll(/\p{M}/gu, '');
      expect(t).toMatch(/(^|[^\p{L}\p{N}])iva/iu);
    }
  });

  it('searches a term with a hyphen or a plus sign as it is written', async () => {
    // Suelto, «35» casa con «37,35» y «d» con casi todo.
    // Si no sale en ninguno, dice en cuántos no se ha podido buscar.
    const nada = await buscarProgramas(E, 'F-35', undefined, undefined, 1);
    expect([nada.total, nada.partidos]).toEqual([0, []]);
    expect(nada.no_salen).toMatch(/^No salen \d+ de los \d+/);
    const r = await buscarProgramas(E, 'I+D', undefined, undefined, 50);
    for (const e of r.partidos.flatMap((p) => p.extractos).filter((x) => !x.recortado))
      expect(`${e.texto} ${e.texto_es ?? ''} ${e.clasificacion_ia.titular}`).toMatch(/I\s*\W\s*D/i);
  });

  it('does not take an acronym for part of another name', async () => {
    await expect(verPartidos(E23, ['IU'])).rejects.toThrow(/No hay ningún partido/);
    await expect(verPartidos(E, ['CiU'])).rejects.toThrow(/No hay ningún partido/);
    await expect(queDice(E19, 'IBI', undefined, false, 1)).rejects.toThrow(/No hay subtemas/);
    await expect(verPartidos(E19, ['Esquerra Republicana'])).rejects.toThrow(/erc \(ERC\).*esquerra/);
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
    const r = await queDice(E, 'vivienda-alquiler', ['pp', 'sdp-psoe-iu-ms'], false, 1);
    expect(r.partidos.map((p) => p.partido)).toEqual(['pp']);
    expect(r.sin_programa?.partidos.map((p) => p.partido)).toEqual(['sdp-psoe-iu-ms']);
    expect(r.sin_programa?.partidos[0]?.socios).toEqual(['PSOE', 'IU', 'MS']);
    await expect(leerPrograma(E, 'sdp-psoe-iu-ms', undefined, 3000)).rejects.toThrow(/no tiene programa/);
    // Sin pedir ninguno no se listan, pero se dice cuántos faltan.
    const todos = await queDice(E19, 'viv-alquiler', undefined, false, 1);
    expect(todos.sin_programa).toBeUndefined();
    expect(todos.no_salen).toMatch(/No salen 64 de los 84/);
  });

  it('links a page only when the extract has one', async () => {
    expect((await verExtracto(E, 'pfac-0048')).url_pdf).not.toContain('#page=');
    expect((await verExtracto(E, 'pp-0001')).url_pdf).toMatch(/#page=3$/);
    // En la web en su idioma: la de castellano enseña la traducción.
    expect((await verExtracto(E, 'erc-0083')).url_web).toMatch(/\/ca\/#\/e\/erc-0083$/);
    expect((await verExtracto(E, 'pnv-0010')).url_pdf).toMatch(/#page=\d+$/);
    await expect(verExtracto(E, 'pp-99999')).rejects.toThrow(/No hay extracto/);
  });
});

describe('Generales de 2023', () => {
  beforeAll(() => indiceElecciones(E23), 120_000);

  it('gives the index with the definitive results of the Junta Electoral, not provisional ones', async () => {
    const r = await indiceElecciones(E23);
    expect(r.eleccion).toMatchObject({
      id: E23,
      resultados: 'definitivo',
      escrutado: { congreso: null, senado: null },
      web: null,
    });
    expect(r.orden).toMatch(/resultados definitivos de la Junta Electoral Central/);
    expect(r.orden).not.toMatch(/provisional|Interior|null %/);
    const suma = (k: 'diputados' | 'senadores') => r.partidos.reduce((t, p) => t + (p[k] ?? 0), 0);
    expect([suma('diputados'), suma('senadores')]).toEqual([350, 208]);
    expect(r.partidos.slice(0, 2).map((p) => p.id)).toEqual(['pp', 'psoe']);
    // La Junta suma en Sumar las listas de otros programas.
    expect(r.partidos.find((p) => p.id === 'sumar')?.familia).toContain('ecp');
    expect(JSON.stringify(r, null, 2).length).toBeLessThanOrEqual(60_000);
    expect((await indiceElecciones(E)).orden).toMatch(/escrutinio provisional del Ministerio/);
  });

  it('shows the PSdeG with the state programme, apart from the declared ones', async () => {
    const [psoe] = (await verPartidos(E23, ['PSdeG-PSOE'])).partidos;
    expect(psoe?.id).toBe('psoe');
    const de = (id: string) => psoe?.candidaturas.find((c) => c.id === id);
    expect(de('psdeg')).toMatchObject({ estatal: expect.stringMatching(/no consta uno propio/) });
    expect(de('psdeg')?.declarado).toBeUndefined();
    expect(de('psc')).toMatchObject({ declarado: expect.any(String) });
    expect(de('psc')?.estatal).toBeUndefined();
    // AHI lleva el manifiesto de CC, que firma: declarado, no propio.
    const [cc] = (await verPartidos(E23, ['A.H.I.'])).partidos;
    expect(cc?.id).toBe('cc');
    expect(cc?.candidaturas.find((c) => c.id === 'ahi')).toMatchObject({ declarado: expect.any(String) });
  });

  it('answers a subtopic and a question with its own topics', async () => {
    const { temas, choques } = await indiceElecciones(E23);
    expect(temas.flatMap((t) => t.subtemas).map((st) => st.id)).toContain('viv-publica');
    const r = await queDice(E23, 'viv-publica', ['pp', 'psoe'], false, 2);
    expect(r.eleccion.id).toBe(E23);
    expect(r.partidos.map((p) => p.partido)).toEqual(['pp', 'psoe']);
    for (const e of r.partidos.flatMap((p) => p.extractos)) {
      expect(e.url_pdf).toMatch(/#page=\d+$/);
      // Sin web con los programas, no hay enlace: ni «null» ni el de otra elección.
      expect(e.url_web).toBeUndefined();
    }
    const eje = choques.find((c) => c.id === 'eje-secretos-oficiales');
    const c = await verChoque(E23, eje!.id, undefined, 5);
    expect(c.pregunta).toBe(eje!.pregunta);
    // Dos extractos de ERC con el mismo texto: cada uno conserva su marca.
    const erc = c.posiciones.flatMap((p) => p.partidos).filter((p) => p.partido === 'erc');
    expect(erc.flatMap((p) => p.citas.map((x) => x.extracto))).toEqual(
      expect.arrayContaining(['erc-0079', 'erc-0170']),
    );
  });

  it('gives a Catalan extract with its translation', async () => {
    const e = await verExtracto(E23, 'erc-0079');
    expect(e.texto).toMatch(/secrets oficials/);
    expect(e.texto_es).toMatch(/secretos oficiales/);
    expect(e.posturas_ia?.length).toBeGreaterThan(0);
  });

  it('does not say a party lacks a programme when nobody has looked for it', async () => {
    const r = await queDice(E23, 'viv-alquiler', ['pacma'], false, 1);
    expect(r.sin_programa?.partidos[0]).toMatchObject({ partido: 'pacma', estado: 'no-buscado' });
    await expect(leerPrograma(E23, 'pacma', undefined, 3000)).rejects.toThrow(/no-buscado.*no se sabe/);
  });
});

describe('Generales de noviembre de 2019', () => {
  beforeAll(() => indiceElecciones(E19), 120_000);

  it('gives the two documents of Vox as Vox, each with its own PDF', async () => {
    const [vox] = (await verPartidos(E19, ['Vox'])).partidos;
    expect(vox?.otros_programas).toHaveLength(1);
    const economico = vox!.otros_programas![0]!;
    expect(vox?.programa?.extractos).toBe(100);
    const de = async (id: string) => verExtracto(E19, id);
    const [medida, propuesta] = [await de('vox-0001'), await de('vox-economia-0025')];
    expect([medida.partido, propuesta.partido]).toEqual(['vox', 'vox']);
    expect(medida.documento).toBeUndefined();
    expect(propuesta.documento).toBe(economico.titulo);
    expect(propuesta.url_pdf.startsWith(economico.url_pdf)).toBe(true);
    expect(medida.url_pdf.startsWith(vox!.programa!.url_pdf)).toBe(true);
    // En una pregunta sale una sola vez, con las citas de los dos.
    const c = await verChoque(E19, 'eje-modelo-pensiones', ['vox-economia'], 5);
    const marcados = c.posiciones.flatMap((p) => p.partidos);
    expect(marcados.every((p) => p.partido === 'vox')).toBe(true);
    // Los avisos dicen de qué documento es cada uno.
    const titulos = [vox!.programa!.titulo, economico.titulo];
    for (const aviso of marcados.flatMap((p) => p.avisos ?? []))
      expect(titulos.some((x) => aviso.startsWith(`${x}: `))).toBe(true);
  });

  it('never mixes two documents in one stretch of a programme', async () => {
    const primero = await leerPrograma(E19, 'vox', undefined, 8000);
    const segundo = await leerPrograma(E19, 'vox', primero.siguiente ?? undefined, 8000);
    expect(primero.total_extractos).toBe(174);
    expect(new Set(primero.ids.map((x) => x.replace(/-\d+$/, '')))).toEqual(new Set(['vox']));
    expect(segundo.url_pdf).not.toBe(primero.url_pdf);
  });

  it('takes a party by its short name before the candidacies that share it', async () => {
    const id = async (escrito: string) =>
      (await verPartidos(E19, [escrito])).partidos.map((p) => p.id);
    expect(await id('Unidas Podemos')).toEqual(['up']);
    expect(await id('Más País')).toEqual(['maspais']);
    expect(await id('pcpc')).toEqual(['pcpc']);
  });

  it('warns that a programme is only a summary or comes from another election', async () => {
    const { partidos } = await verPartidos(E19, ['Més Compromís', 'Más País']);
    const avisos = (id: string) => partidos.find((p) => p.id === id)?.programa?.avisos.join(' ');
    expect(avisos('compromis')).toMatch(/28 de abril/);
    expect(avisos('maspais')).toMatch(/resumen/);
  });
});

describe('Varias elecciones', () => {
  it('uses the latest by default and the one asked for otherwise', async () => {
    const { elecciones } = await indiceElecciones(E);
    const fechas = elecciones.map((e) => e.id.slice(-7));
    expect(fechas).toEqual([...fechas].sort().reverse());
    expect(await llama('ver_extracto', { id: 'pp-0001' })).toContain(E);
    const r = await llama('ver_extracto', { id: 'pp-0001', eleccion: E23 });
    expect(r).toContain(E23);
    expect(r).not.toContain(E);
  }, 60_000);

  it('says which elections there are when something is not in the one asked for', async () => {
    for (const fallo of [
      verExtracto(E23, 'fa-0001'),
      verPartidos(E23, ['Frente Amplio']),
      queDice(E23, 'no-existe', undefined, false, 1),
      verChoque(E23, 'no-existe', undefined, 1),
    ])
      await expect(fallo).rejects.toThrow(
        /solo en generales-2023-07.*generales-2026-11.*generales-2023-07/,
      );
    const r = await llama('indice_elecciones', { eleccion: 'generales-1982-10' });
    expect(r).toMatch(/No hay datos de esa elección.*generales-2026-11.*generales-2023-07/);
  });

  it('keeps the same id of two elections apart', async () => {
    const [a, b] = [await verExtracto(E, 'psoe-0100'), await verExtracto(E23, 'psoe-0100')];
    expect(a.texto).not.toBe(b.texto);
    expect([a.eleccion.id, b.eleccion.id]).toEqual([E, E23]);
  });
});

describe('coaliciones con los programas de sus socios', () => {
  const COALICION = 'eh-bildu-independentzia-ezkerretik';

  it('trae las propuestas de los dos socios, cada una con su nombre', async () => {
    const r = await queDice(E23, 'viv-alquiler', [COALICION], false, 1);
    expect(r.partidos.map((p) => p.partido).sort()).toEqual(['bildu', 'erc']);
    const [c] = r.sin_programa?.partidos ?? [];
    expect(c?.partido).toBe(COALICION);
    expect(c?.programas_socios?.map((p) => p.partido)).toEqual(['bildu', 'erc']);
  });

  it('también en 2026, sin atribuirle a la coalición el de ninguno', async () => {
    const r = await queDice(E, 'vivienda-alquiler', ['eh-bildu-erc'], false, 1);
    expect(r.partidos.map((p) => p.partido).sort()).toEqual(['bildu', 'erc']);
    expect(r.sin_programa?.partidos.map((p) => p.partido)).toEqual(['eh-bildu-erc']);
  });

  it('cuenta sus escaños una sola vez, en la coalición', async () => {
    const { partidos } = await indiceElecciones(E23);
    const senadores = (id: string) => partidos.find((p) => p.id === id)?.senadores;
    expect(senadores(COALICION)).toBe(4);
    expect(senadores('bildu')).toBeNull();
    expect(partidos.reduce((t, p) => t + (p.senadores ?? 0), 0)).toBe(208);
    expect(partidos.reduce((t, p) => t + (p.diputados ?? 0), 0)).toBe(350);
  });

  it('desde cada socio se llega a la coalición y a lo que sacó', async () => {
    const { partidos } = await verPartidos(E23, ['EH Bildu', 'ERC']);
    for (const p of partidos)
      expect(p.de_socio_en?.map((c) => [c.partido, c.senadores])).toContainEqual([COALICION, 4]);
  });

  it('no da por vacío lo que un partido sacó en coalición', async () => {
    await expect(verResultados(E, undefined, ['erc'], 'senado')).rejects.toThrow(
      /eh-bildu-erc, erc-eh-bildu/,
    );
    const r = await verResultados(E, undefined, ['psoe'], 'senado');
    expect(r.aparte).toMatch(/sdp-psoe-iu-ms/);
  });

  it('reconoce al socio que el BOE escribe de otra forma, y no al que solo se llama igual', async () => {
    const { partidos } = await verPartidos(E, ['fa', 'compromis']);
    const de = (id: string) =>
      partidos.find((p) => p.id === id)?.de_socio_en?.map((c) => c.partido) ?? [];
    expect(de('fa')).toEqual(expect.arrayContaining(['comuns', 'arames', 'c-dem']));
    // Sa Unió es de Compromís amb Formentera.
    expect(de('compromis')).toEqual(['sdp-psoe-compromis-eupv']);
  });

  it('para leerla entera, manda a los programas de los socios', async () => {
    await expect(leerPrograma(E23, COALICION, undefined, 500)).rejects.toThrow(/bildu.*erc/);
  });
});

describe.each([
  [E, 350, 209],
  [E23, 350, 208],
  [E19, 350, 208],
] as const)('resultados lista a lista (%s)', (e, diputados, senadores) => {
  const escanos = (cs: Awaited<ReturnType<typeof verResultados>>['congreso']) =>
    (cs ?? []).flatMap((c) => c.listas).reduce((t, l) => t + (l.escanos ?? 0), 0);

  it('reparte todos los escaños', async () => {
    const { partidos } = await indiceElecciones(e);
    let congreso = 0;
    let senado = 0;
    for (const { id } of partidos) {
      const r = await verResultados(e, undefined, [id], undefined);
      congreso += escanos(r.congreso);
      senado += escanos(r.senado);
    }
    expect(congreso).toBe(diputados);
    expect(senado).toBe(senadores);
    await expect(
      verResultados(e, undefined, partidos.map((p) => p.id), undefined),
    ).rejects.toThrow(/no caben/);
  });

  it('da una isla en el Senado, sin inventar votos por lista', async () => {
    const r = await verResultados(e, 'la gomera', undefined, undefined);
    expect(r.congreso).toBeUndefined();
    expect(r.senado?.[0]?.listas[0]).toMatchObject({ partido: 'asg', votos: null, escanos: 1 });
  });

  it('busca la provincia y la isla en su cámara', async () => {
    const r = await verResultados(e, 'Tenerife', undefined, undefined);
    expect(r.congreso?.map((c) => c.circunscripcion)).toEqual(['Santa Cruz de Tenerife']);
    expect(r.senado?.map((c) => c.circunscripcion)).toEqual(['Tenerife']);
  });

  it('dice qué circunscripciones hay si no casa ninguna', async () => {
    await expect(verResultados(e, 'Lisboa', undefined, undefined)).rejects.toThrow(/Zaragoza/);
  });
});

describe('programas publicados solo como página web', () => {
  it('no enlaza a una página de un PDF que no existe', async () => {
    const r = await queDice(E, 'vivienda-okupacion-desahucios', ['upn-pp'], false, 1);
    expect(r.partidos[0]?.extractos[0]?.url_pdf).toBe('https://upn-pp.es/');
  });
});
