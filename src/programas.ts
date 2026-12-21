// Servidor MCP de los programas electorales: lo que propone cada partido con su texto literal y su
// página, ordenado por temas, las preguntas en que chocan y cada programa entero, con las
// candidaturas oficiales que lo llevan. Sirve una foto de programas-electorales
// (data/programas/<elección>.json, que genera scripts/programas.ts): un programa no cambia después
// de las elecciones.
import { z } from 'zod';
import { fold, READ_ONLY_LOCAL, run, server, SourceError } from './comun';

const SOURCE =
  'Fuente: programas-electorales (github.com/Jamarlli/programas-electorales): las candidaturas proclamadas en el BOE, los resultados del Ministerio del Interior y los programas que publicó cada partido, trabajados por Programas 29N (de dónde sale cada uno, en ver_partidos). El texto de los programas es de cada partido. La traducción al castellano de los que están en otra lengua es automática, de Programas 29N, y no tiene licencia propia. Titulares, clasificación y posturas son de Programas 29N, hechos con IA (CC BY 4.0).';

/** Las elecciones con datos, de la más reciente a la más antigua. Cada una es un fichero de data/programas. */
const ELECCIONES = [
  {
    id: 'generales-2026-11',
    nombre: 'Elecciones generales del 29 de noviembre de 2026',
    legislatura: 'XVI',
  },
] as const;
type Eleccion = (typeof ELECCIONES)[number]['id'];

const s = z.string();
const n = z.number();
// null: no se presenta a esa cámara.
const partido = {
  id: s,
  corto: s,
  nombre: s,
  diputados: n.nullable(),
  senadores: n.nullable(),
  votos: n.nullable(),
  candidaturas: z.array(
    z.object({
      id: s,
      nombre: s,
      siglas: s.nullable(),
      congreso: s.optional(),
      senado: s.optional(),
      diputados: n.nullable(),
      senadores: n.nullable(),
      votos: n.nullable(),
      // No lo publica con su nombre: lleva el programa porque lo dice el partido, otro o la prensa.
      declarado: z.literal(true).optional(),
      anexos: z.array(s),
    }),
  ),
  // Los demás partidos con que Interior suma sus resultados (su agrupación).
  familia: z.array(s),
};
const foto = z.object({
  eleccion: z.object({
    id: s,
    nombre: s,
    legislatura: s,
    fecha: s,
    resultados: s,
    escrutado: z.object({ congreso: n, senado: n }),
    fecha_datos: s,
    fecha_programas: s,
    // La web de Programas 29N, donde cada extracto tiene su enlace.
    web: s,
  }),
  // Cada partido es un programa con las candidaturas del BOE que lo llevan, o una candidatura sin
  // programa; por escaños.
  partidos: z.array(
    z.union([
      z.object({
        ...partido,
        programa: z.object({
          titulo: s,
          idioma: s,
          // De dónde sale («oficial (pp.es)», «copia en la Wayback Machine»…) y sus avisos.
          origen: s,
          url_pdf: s,
          url_origen: s,
          url_web: s,
          avisos: z.array(s),
        }),
      }),
      z.object({
        ...partido,
        sin_programa: z.object({ estado: s, nota: s }),
        // Los partidos que nombra el BOE en una coalición sin programa.
        socios: z.array(s),
      }),
    ]),
  ),
  bloques: z.array(
    z.object({ id: s, nombre: s, subtemas: z.array(z.object({ id: s, nombre: s, incluye: s })) }),
  ),
  ejes: z.array(
    z.object({
      id: s,
      subtema: s,
      pregunta: s,
      posiciones: z.array(z.object({ id: s, nombre: s })),
    }),
  ),
  rutas: z.array(z.array(s)),
  // Id, partido, orden en su programa, número de medida, ruta (índice en `rutas`), página del PDF,
  // palabras, texto literal, traducción al castellano, titular, subtema y otros subtemas.
  extractos: z.array(
    z.tuple([s, s, n, s.nullable(), n, n.nullable(), n, s, s.nullable(), s, s, z.array(s)]),
  ),
  // Pregunta, posición, extracto, cita literal y su traducción al castellano.
  choques: z.array(z.tuple([s, s, s, s, s.nullable()])),
});
type Foto = z.infer<typeof foto>;
type Partido = Foto['partidos'][number];
type ConPrograma = Extract<Partido, { programa: unknown }>;
type SinPrograma = Exclude<Partido, ConPrograma>;
const tienePrograma = (p: Partido): p is ConPrograma => 'programa' in p;
const sinProgramaPropio = (p: Partido): p is SinPrograma => !tienePrograma(p);

/** Lo que la foto enlaza por id (o por posición en `rutas`) tiene que existir: si no, la foto está mal. */
function exige<V>(v: V | undefined, que: string, clave: string | number): V {
  if (v === undefined) throw new Error(`La foto de programas no tiene ${que} ${clave}`);
  return v;
}

function indexa(f: Foto) {
  const conPrograma = f.partidos.filter(tienePrograma);
  const partidos = new Map(conPrograma.map((p) => [p.id, p]));
  const extractos = f.extractos.map(
    ([
      id,
      partido,
      orden,
      numero,
      ruta,
      pagina,
      palabras,
      texto,
      texto_es,
      titular,
      subtema,
      otros,
    ]) => ({
      id,
      partido: exige(partidos.get(partido), 'el partido', partido).id,
      orden,
      numero,
      ruta: exige(f.rutas[ruta], 'la ruta', ruta),
      pagina,
      palabras,
      texto,
      texto_es,
      titular,
      subtema,
      otros,
      // Para buscar por comienzo de palabra: «iva» no es «privada».
      palabrasBuscables: ` ${palabrasDe(`${texto} ${texto_es ?? ''} ${titular}`).join(' ')}`,
    }),
  );
  const porPartido = new Map(
    conPrograma.map((p) => [p.id, extractos.filter((e) => e.partido === p.id)]),
  );
  const porId = new Map(extractos.map((e) => [e.id, e]));
  const ejes = new Map(f.ejes.map((e) => [e.id, e]));
  const choques = f.choques.map(([eje, posicion, extracto, cita, cita_es]) => {
    const e = exige(ejes.get(eje), 'la pregunta', eje);
    return {
      eje: e,
      posicion: exige(
        e.posiciones.find((p) => p.id === posicion),
        'la posición',
        posicion,
      ),
      extracto: exige(porId.get(extracto), 'el extracto', extracto),
      cita,
      cita_es,
    };
  });
  return { ...f, extractos, choques, porId, porPartido, partido: partidos };
}
type Datos = ReturnType<typeof indexa>;
type Extracto = Datos['extractos'][number];

const cargados = new Map<Eleccion, Promise<Datos>>();
// Cada elección pesa unos 7 MB: se lee la primera vez que se pide, no al arrancar.
function datos(id: Eleccion) {
  let p = cargados.get(id);
  if (!p) {
    p = import(`../data/programas/${id}.json`).then(
      (m: { default: unknown }) => {
        const f = foto.parse(m.default);
        if (f.eleccion.id !== id)
          throw new Error(`data/programas/${id}.json no es de la elección ${id}`);
        return indexa(f);
      },
      (error: unknown) => {
        // Un fallo de lectura no se queda guardado: la próxima llamada lo vuelve a intentar.
        cargados.delete(id);
        throw error;
      },
    );
    cargados.set(id, p);
  }
  return p;
}

const palabrasDe = (texto: string) =>
  fold(texto)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * Un partido por su id o nombre corto, o por el id, las siglas o el nombre de una de sus
 * candidaturas («PSC» es el PSOE); si no, por un trozo de un nombre.
 */
function resuelvePartido(d: Datos, escrito: string): Partido {
  const k = fold(escrito);
  const nombres = (p: Partido) => [
    p.id,
    p.corto,
    ...p.candidaturas.flatMap((c) => [c.id, c.nombre, ...(c.siglas ? [c.siglas] : [])]),
  ];
  const exactos = d.partidos.filter((p) => nombres(p).some((v) => fold(v) === k));
  const candidatos = exactos.length
    ? exactos
    : d.partidos.filter((p) => nombres(p).some((v) => fold(v).includes(k)));
  const [unico, ...otros] = candidatos;
  if (unico && !otros.length) return unico;
  throw new SourceError(
    `${candidatos.length ? 'Hay varios partidos que casan' : 'No hay ningún partido que case'} con «${escrito}». Usa uno de estos ids: ${(candidatos.length ? candidatos : d.partidos).map((p) => `${p.id} (${p.corto})`).join(', ')}.`,
  );
}

/**
 * Los partidos pedidos, por escaños (el mismo orden siempre), separados en los que tienen programa
 * y los que no; sin lista, todos los que tienen programa.
 */
function resuelvePartidos(d: Datos, escritos: string[] | undefined) {
  const ids = escritos && new Set(escritos.map((e) => resuelvePartido(d, e).id));
  const pedidos = ids ? d.partidos.filter((p) => ids.has(p.id)) : d.partidos;
  return { con: pedidos.filter(tienePrograma), sin: ids ? pedidos.filter(sinProgramaPropio) : [] };
}

const sinPrograma = (sin: SinPrograma[]) =>
  sin.length
    ? {
        partidos: sin.map((p) => ({
          partido: p.id,
          nombre: p.corto,
          estado: p.sin_programa.estado,
          nota: p.sin_programa.nota,
          socios: p.socios.length ? p.socios : undefined,
        })),
        nota: 'No hay programa suyo con texto. Que una coalición no lo tenga no quiere decir que use el de un socio: el de cada socio es suyo, no de la coalición.',
      }
    : undefined;

/** Por id o nombre exactos; si no, por un trozo del nombre: «Cultura» no es «Agricultura». */
function resuelve<T extends { id: string }>(
  opciones: T[],
  nombre: (x: T) => string,
  escrito: string,
  que: string,
) {
  const k = fold(escrito);
  const exactos = opciones.filter((x) => fold(x.id) === k || fold(nombre(x)) === k);
  const candidatos = exactos.length
    ? exactos
    : opciones.filter((x) => fold(x.id).includes(k) || fold(nombre(x)).includes(k));
  const [unico, ...otros] = candidatos;
  if (unico && !otros.length) return unico;
  throw new SourceError(
    candidatos.length
      ? `Casan con «${escrito}» ${candidatos.length} ${que}: ${candidatos.map((x) => `${x.id} (${nombre(x)})`).join(', ')}.`
      : `No hay ${que} que casen con «${escrito}». Los ids están en indice_elecciones.`,
  );
}

const resuelveSubtema = (d: Datos, escrito: string) =>
  resuelve(
    d.bloques.flatMap((b) => b.subtemas.map((st) => ({ ...st, bloque: b.nombre }))),
    (st) => st.nombre,
    escrito,
    'subtemas',
  );

const resuelveEje = (d: Datos, escrito: string) =>
  resuelve(d.ejes, (e) => e.pregunta, escrito, 'preguntas');

const RECORTE = 120;
function recorta(texto: string) {
  const w = texto.split(/\s+/);
  return w.length > RECORTE
    ? { texto: `${w.slice(0, RECORTE).join(' ')} […]`, recortado: true }
    : { texto };
}

const urlPdf = (p: ConPrograma, pagina: number | null) =>
  pagina === null ? p.programa.url_pdf : `${p.programa.url_pdf}#page=${pagina}`;
// En la web en el idioma del programa: la de castellano enseña la traducción.
const urlWeb = (p: ConPrograma, id: string) => `${p.programa.url_web}#/e/${id}`;
// Lo que hay que saber del programa antes de citarlo (copia antigua, PDF que ha cambiado…).
const avisos = (p: ConPrograma) => (p.programa.avisos.length ? p.programa.avisos : undefined);

/** Un extracto para el asistente: el texto del partido y, aparte, lo que pone Programas 29N. */
function ficha(d: Datos, e: Extracto, corto: boolean) {
  const p = exige(d.partido.get(e.partido), 'el partido', e.partido);
  const original = corto ? recorta(e.texto) : { texto: e.texto };
  const traducido =
    e.texto_es === null ? undefined : corto ? recorta(e.texto_es) : { texto: e.texto_es };
  return {
    id: e.id,
    partido: p.id,
    seccion: e.ruta.length ? e.ruta.join(' › ') : undefined,
    medida: e.numero ?? undefined,
    pagina: e.pagina,
    texto: original.texto,
    texto_es: traducido?.texto,
    recortado: original.recortado || traducido?.recortado,
    url_pdf: urlPdf(p, e.pagina),
    url_web: urlWeb(p, e.id),
    programas29n: { titular: e.titular, subtema: e.subtema },
  };
}

// Caracteres del JSON que recibe el asistente (unos 17.000 tokens): los clientes cortan las
// respuestas largas.
const PRESUPUESTO = 60_000;
const tamano = (x: unknown) => JSON.stringify(x, null, 2).length;

/**
 * El mismo cupo para cada partido. Si la respuesta entera no cabe, se baja para todos por igual: un
 * tope total dejaría fuera a los últimos de la lista.
 */
function conCupo<T>(pedido: number, monta: (cupo: number, aviso: string | undefined) => T): T {
  return ajusta(pedido, (cupo) =>
    monta(
      cupo,
      cupo < pedido
        ? `Para que quepa, ${cupo} por partido en vez de ${pedido}. Filtra partidos para ver más.`
        : undefined,
    ),
  );
}

/** La respuesta con el mayor n, hasta maximo (y nunca menos de 1), que cabe en el presupuesto. */
function ajusta<T>(maximo: number, monta: (n: number) => T): T {
  const entera = monta(maximo);
  if (tamano(entera) <= PRESUPUESTO) return entera;
  let cabe = 1;
  let noCabe = maximo;
  while (noCabe - cabe > 1) {
    const medio = Math.floor((cabe + noCabe) / 2);
    if (tamano(monta(medio)) <= PRESUPUESTO) cabe = medio;
    else noCabe = medio;
  }
  return monta(cabe);
}

function porPartidos(d: Datos, partidos: ConPrograma[], aciertos: Extracto[]) {
  const grupos = partidos.map((p) => ({
    p,
    fichas: aciertos.filter((e) => e.partido === p.id).map((e) => ficha(d, e, true)),
  }));
  const con = grupos.filter((g) => g.fichas.length);
  return {
    con,
    sin: grupos.filter((g) => !g.fichas.length).map((g) => g.p.id),
    salida: (cupo: number) =>
      con.map((g) => ({
        partido: g.p.id,
        nombre: g.p.corto,
        avisos: avisos(g.p),
        total: g.fichas.length,
        extractos: g.fichas.slice(0, cupo),
      })),
  };
}

const orden = (d: Datos) =>
  `Por escaños de esta elección: diputados, después senadores y después votos al Congreso. Las cifras de cada partido suman las de las candidaturas que llevan su programa (ver_partidos da las de cada una, con el escrutinio ${d.eleccion.resultados} del Ministerio del Interior: ${pct(d.eleccion.escrutado.congreso)} % en el Congreso y ${pct(d.eleccion.escrutado.senado)} % en el Senado). No son el total que da Interior para su agrupación, que puede juntar candidaturas con programas distintos (familia), y no cuentan las coaliciones sin programa en que va como socio (socios): el Senado de Progreso no suma al PSOE, ni EH Bildu-ERC a ERC. null es que ninguna candidatura con este programa se presenta a esa cámara, no que el partido no vaya en coalición. En el Senado no hay votos por candidatura. No es una valoración.`;
const pct = (x: number) => x.toLocaleString('es-ES');

export async function indiceElecciones(id: Eleccion) {
  const d = await datos(id);
  return {
    elecciones: ELECCIONES,
    eleccion: d.eleccion,
    orden: orden(d),
    partidos: d.partidos.map((p) => ({
      id: p.id,
      corto: p.corto,
      diputados: p.diputados,
      senadores: p.senadores,
      candidaturas:
        p.candidaturas.length > 1 ? p.candidaturas.map((c) => c.siglas ?? c.nombre) : undefined,
      programa: tienePrograma(p) ? p.programa.titulo : undefined,
      // Sus siglas del BOE pueden confundir («NC-BC, PODEMOS, IU, SUMAR» no es Podemos).
      nombre: tienePrograma(p) ? undefined : p.nombre,
      sin_programa: tienePrograma(p) ? undefined : p.sin_programa.estado,
      // Una coalición con un partido dentro no siempre está en su familia: el BOE dice quién va.
      socios: tienePrograma(p) || !p.socios.length ? undefined : p.socios,
      familia: p.familia.length ? p.familia : undefined,
    })),
    temas: d.bloques.map((b) => ({
      id: b.id,
      nombre: b.nombre,
      subtemas: b.subtemas.map((st) => ({ id: st.id, nombre: st.nombre })),
    })),
    choques: d.ejes.map((e) => ({
      id: e.id,
      pregunta: e.pregunta,
      posiciones: e.posiciones.map((p) => p.id),
    })),
  };
}

export async function verPartidos(id: Eleccion, partidos: string[]) {
  const d = await datos(id);
  const ids = new Set(partidos.map((e) => resuelvePartido(d, e).id));
  return {
    eleccion: d.eleccion.nombre,
    orden: orden(d),
    partidos: d.partidos
      .filter((p) => ids.has(p.id))
      .map((p) => ({
        ...p,
        programa: tienePrograma(p)
          ? {
              ...p.programa,
              extractos: exige(d.porPartido.get(p.id), 'el partido', p.id).length,
            }
          : undefined,
        familia: p.familia.length ? p.familia : undefined,
      })),
  };
}

export async function queDice(
  id: Eleccion,
  subtema: string,
  partidos: string[] | undefined,
  secundarios: boolean,
  porPartido: number,
) {
  const d = await datos(id);
  const st = resuelveSubtema(d, subtema);
  const aciertos = d.extractos.filter(
    (e) => e.subtema === st.id || (secundarios && e.otros.includes(st.id)),
  );
  const pedidos = resuelvePartidos(d, partidos);
  const r = porPartidos(d, pedidos.con, aciertos);
  return conCupo(porPartido, (cupo, aviso) => ({
    eleccion: d.eleccion.nombre,
    subtema: { id: st.id, nombre: st.nombre, bloque: st.bloque, incluye: st.incluye },
    por_partido: cupo,
    aviso,
    partidos: r.salida(cupo),
    partidos_sin_extractos: r.sin.length
      ? {
          partidos: r.sin,
          nota: 'Su programa no tiene extractos clasificados aquí. Puede tratarlo en otro subtema: prueba buscar_programas.',
        }
      : undefined,
    sin_programa: sinPrograma(pedidos.sin),
  }));
}

export async function buscarProgramas(
  id: Eleccion,
  q: string,
  partidos: string[] | undefined,
  subtema: string | undefined,
  porPartido: number,
) {
  const d = await datos(id);
  const pedidos = resuelvePartidos(d, partidos);
  const w = palabrasDe(q);
  if (!w.length) throw new SourceError('Escribe alguna palabra que buscar.');
  const st = subtema === undefined ? undefined : resuelveSubtema(d, subtema);
  const aciertos = d.extractos.filter(
    (e) =>
      (!st || e.subtema === st.id || e.otros.includes(st.id)) &&
      w.every((x) => e.palabrasBuscables.includes(` ${x}`)),
  );
  if (!aciertos.length)
    throw new SourceError(
      `Ningún extracto contiene todas estas palabras: «${q}». Prueba con menos palabras o sin filtros. Que no salga no quiere decir que un partido no lo proponga con otras palabras.`,
    );
  const r = porPartidos(d, pedidos.con, aciertos);
  return conCupo(porPartido, (cupo, aviso) => ({
    eleccion: d.eleccion.nombre,
    total: r.con.reduce((t, g) => t + g.fichas.length, 0),
    por_partido: cupo,
    aviso,
    partidos: r.salida(cupo),
    partidos_sin_resultados: r.sin.length
      ? {
          partidos: r.sin,
          nota: 'Ningún extracto suyo contiene estas palabras. Puede proponerlo con otras: prueba que_dice con el subtema.',
        }
      : undefined,
    sin_programa: sinPrograma(pedidos.sin),
  }));
}

export async function verChoque(
  id: Eleccion,
  eje: string,
  partidos: string[] | undefined,
  citas: number,
) {
  const d = await datos(id);
  const e = resuelveEje(d, eje);
  const { con: pedidos, sin: sinProg } = resuelvePartidos(d, partidos);
  const marcas = d.choques.filter((c) => c.eje.id === e.id);
  const deUno = (posicion: string, p: ConPrograma) =>
    marcas
      .filter((c) => c.posicion.id === posicion && c.extracto.partido === p.id)
      .map(({ extracto: x, cita, cita_es }) => ({
        texto: cita,
        texto_es: cita_es ?? undefined,
        extracto: x.id,
        pagina: x.pagina,
        url_pdf: urlPdf(p, x.pagina),
        url_web: urlWeb(p, x.id),
      }));
  const posiciones = e.posiciones.map((pos) => ({
    ...pos,
    partidos: pedidos
      .map((p) => ({
        partido: p.id,
        nombre: p.corto,
        avisos: avisos(p),
        citas: deUno(pos.id, p),
      }))
      .filter((g) => g.citas.length),
  }));
  const conPostura = new Set(posiciones.flatMap((pos) => pos.partidos.map((g) => g.partido)));
  const sin = pedidos.filter((p) => !conPostura.has(p.id)).map((p) => p.id);
  return conCupo(citas, (cupo, aviso) => ({
    eleccion: d.eleccion.nombre,
    pregunta: e.pregunta,
    citas_por_partido: cupo,
    aviso,
    posiciones: posiciones.map((pos) => ({
      ...pos,
      partidos: pos.partidos.map((g) => ({
        ...g,
        total: g.citas.length,
        citas: g.citas.slice(0, cupo),
      })),
    })),
    sin_postura_marcada: sin.length
      ? {
          partidos: sin,
          nota: 'Su programa no se pronuncia sobre esto de forma clasificable. No significa que esté en contra.',
        }
      : undefined,
    sin_programa: sinPrograma(sinProg),
  }));
}

export async function verExtracto(id: Eleccion, extracto: string) {
  const d = await datos(id);
  const e = d.porId.get(extracto);
  if (!e) throw new SourceError(`No hay extracto ${extracto} en ${d.eleccion.nombre}.`);
  const posturas = d.choques
    .filter((c) => c.extracto.id === extracto)
    .map((c) => ({ pregunta: c.eje.pregunta, posicion: c.posicion.nombre }));
  return {
    eleccion: d.eleccion.nombre,
    ...ficha(d, e, false),
    avisos: avisos(exige(d.partido.get(e.partido), 'el partido', e.partido)),
    posturas_programas29n: posturas.length ? posturas : undefined,
  };
}

export async function leerPrograma(
  id: Eleccion,
  partido: string,
  desde: number | undefined,
  palabras: number,
) {
  const d = await datos(id);
  const p = resuelvePartido(d, partido);
  if (!tienePrograma(p))
    throw new SourceError(
      `${p.corto} no tiene programa con texto (${p.sin_programa.estado}). ${p.sin_programa.nota}`,
    );
  const todos = exige(d.porPartido.get(p.id), 'el partido', p.id);
  const inicio = desde ?? 1;
  if (inicio < 1 || inicio > todos.length)
    throw new SourceError(
      `El programa de ${p.corto} va del 1 al ${todos.length}: «desde» está fuera.`,
    );
  const pedido: Extracto[] = [];
  let cuenta = 0;
  for (const e of todos.slice(inicio - 1)) {
    if (pedido.length && cuenta >= palabras) break;
    pedido.push(e);
    cuenta += e.palabras;
  }
  const secciones =
    desde === undefined
      ? todos.reduce<
          { seccion: string | undefined; desde: number; pagina: number | null; palabras: number }[]
        >((acc, e) => {
          // Lo que va antes del primer encabezado (título, presentación) no tiene sección.
          const seccion = e.ruta.length ? e.ruta.slice(0, 2).join(' › ') : undefined;
          const previo = acc.at(-1);
          if (previo && previo.seccion === seccion) previo.palabras += e.palabras;
          else acc.push({ seccion, desde: e.orden, pagina: e.pagina, palabras: e.palabras });
          return acc;
        }, [])
      : undefined;
  // Si el tramo pedido no cabe, se acorta: el resto llega con siguiente.
  return ajusta(pedido.length, (n) => {
    const tramo = pedido.slice(0, n);
    // Un encabezado cada vez que cambia la sección, como el programa original.
    const md: string[] = [];
    let previa: string[] = [];
    let pagina: number | null = null;
    for (const e of tramo) {
      e.ruta.forEach((seg, k) => {
        if (previa[k] !== seg || e.ruta.slice(0, k).join() !== previa.slice(0, k).join())
          md.push(`${'#'.repeat(Math.min(k + 2, 6))} ${seg}`, '');
      });
      previa = e.ruta;
      if (e.pagina !== null && e.pagina !== pagina) md.push(`<!-- página ${e.pagina} -->`, '');
      pagina = e.pagina ?? pagina;
      md.push(e.texto, '');
    }
    const ultimo = tramo.at(-1);
    if (!ultimo) throw new Error('Tramo vacío');
    return {
      eleccion: d.eleccion.nombre,
      partido: p.id,
      titulo: p.programa.titulo,
      fuente: p.programa.origen,
      url_pdf: p.programa.url_pdf,
      url_origen: p.programa.url_origen,
      avisos: avisos(p),
      total_extractos: todos.length,
      secciones,
      desde: inicio,
      hasta: ultimo.orden,
      ids: tramo.map((e) => e.id),
      siguiente: ultimo.orden < todos.length ? ultimo.orden + 1 : null,
      texto: md.join('\n'),
    };
  });
}

const INSTRUCTIONS = `Programas electorales en España: lo que propone cada partido, con su texto literal y la página del PDF, ordenado por temas; las preguntas en que chocan («Dónde chocan»), y cada programa entero.
- Elige elecciones con eleccion; por defecto, las más recientes. indice_elecciones da las elecciones con datos y, de la elegida, los partidos por escaños, los temas y subtemas y las preguntas.
- Están todas las candidaturas proclamadas en el BOE, ninguna más. Cada partido es un programa con las candidaturas que lo llevan (el del PSOE lo llevan también el PSC, el PSdeG…); las que no tienen programa salen solas, con su estado. Las que se presentan con programas distintos van por separado, aunque Interior sume sus resultados (familia).
- Dónde se presenta cada candidatura, de dónde sale su programa, sus avisos y los socios de una coalición: ver_partidos. Para «qué dice X en tal sitio», mira qué candidatura de X, de su familia o de una coalición con X entre sus socios (el BOE los da con otro nombre o en otra lengua: «FRONT AMPLI») se presenta allí y usa su programa, o di que no tiene. Si no la encuentras, di que no la ves en estos datos, no que X no se presenta.
- Escaños y votos: lee orden. No cuentan las coaliciones sin programa en que el partido va como socio: búscalas por socios antes de decir cuántos sacó o si se presentó. null es que ninguna candidatura con ese programa va a esa cámara, no que falte el dato. declarado: la candidatura no publica programa con su nombre y lleva ese porque lo ha dicho ella, otro partido o la prensa; dilo así.
- Antes de citar, mira avisos: dicen si el texto es de una copia antigua o el PDF ha cambiado.
- Para un tema: que_dice con un subtema. Para algo concreto: buscar_programas. Para comparar posturas: ver_choque. Para citar entero: ver_extracto. Para leer un programa de principio a fin: leer_programa, tramo a tramo con siguiente.
- No atribuyas a una coalición sin programa el de uno de sus socios: di que no tiene y, si sirve, enseña el del socio como del socio.
- Cita solo texto (o la cita de ver_choque), que es literal del partido; di el partido y la página y enlaza url_pdf o url_web. La cita de una postura puede diferir del texto en marcas de formato (*, _, comillas, espacios).
- titular, subtema y las posturas son de Programas 29N, hechos con IA: orientan y pueden fallar. No los presentes como palabras del partido.
- texto_es es una traducción automática revisada de los programas en catalán, valenciano o gallego: úsala para entender, pero cita el original.
- Que un partido no salga en un subtema, en una búsqueda o en una pregunta no significa que esté en contra: su programa no lo dice así o no está clasificado ahí. Dilo.
- Todos los partidos reciben el mismo cupo en cada respuesta; van por escaños, que no es una valoración. No recomiendes partidos.
- Para contrastar un programa con lo que hizo después el partido, si tienes el servidor del Congreso, sus votaciones de la legislatura de esas elecciones (indice_elecciones la da). Van por grupo parlamentario, no por partido.
${SOURCE}`;

const eleccion = z
  .enum(ELECCIONES.map((e) => e.id))
  .default(ELECCIONES[0].id)
  .describe(
    `Elecciones: ${ELECCIONES.map((e) => `${e.id} (${e.nombre})`).join('; ')}. Por defecto, las más recientes.`,
  );
const partidos = z
  .array(z.string().max(80))
  .min(1)
  .max(30)
  .optional()
  .describe(
    'Ids de partido de indice_elecciones o nombres, también de sus candidaturas: «PP», «PSC», «Frente Amplio». Sin lista, todos los que tienen programa.',
  );
const porPartido = z
  .number()
  .int()
  .min(1)
  .max(50)
  .default(3)
  .describe(
    'Cuántos extractos como mucho de cada partido. Si no caben, se baja para todos por igual.',
  );

export function createProgramasMcp() {
  return server(
    { name: 'reforma-digital-programas', title: 'Programas electorales' },
    INSTRUCTIONS,
    (s) => {
      s.registerTool(
        'indice_elecciones',
        {
          title: 'Índice de elecciones',
          description:
            'Las elecciones con datos y, de las elegidas, los partidos por escaños (con sus candidaturas, su programa o su estado y socios, y su familia), los temas y subtemas y las preguntas de «Dónde chocan».',
          inputSchema: z.object({ eleccion }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ eleccion }) => run(SOURCE, () => indiceElecciones(eleccion)),
      );
      s.registerTool(
        'ver_partidos',
        {
          title: 'Ver partidos',
          description:
            'De cada partido: sus candidaturas oficiales con dónde se presenta cada una y sus escaños, su programa (de dónde sale y sus avisos) o, si no lo tiene, su estado y los socios de la coalición.',
          inputSchema: z.object({
            partidos: z
              .array(z.string().max(80))
              .min(1)
              .max(10)
              .describe('Ids de indice_elecciones o nombres, como «PSC» o «Frente Amplio».'),
            eleccion,
          }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ partidos, eleccion }) => run(SOURCE, () => verPartidos(eleccion, partidos)),
      );
      s.registerTool(
        'que_dice',
        {
          title: 'Qué dice cada partido',
          description:
            'Lo que dice cada partido de un subtema, como «Alquiler», en el orden de su programa y con el mismo cupo para todos.',
          inputSchema: z.object({
            subtema: z
              .string()
              .max(100)
              .describe('Id de indice_elecciones, como «vivienda-alquiler», o su nombre.'),
            partidos,
            incluir_secundarios: z
              .boolean()
              .default(false)
              .describe('Añade los extractos que tratan el subtema de pasada.'),
            por_partido: porPartido,
            eleccion,
          }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ subtema, partidos, incluir_secundarios, por_partido, eleccion }) =>
          run(SOURCE, () => queDice(eleccion, subtema, partidos, incluir_secundarios, por_partido)),
      );
      s.registerTool(
        'buscar_programas',
        {
          title: 'Buscar en los programas',
          description:
            'Extractos que contienen todas las palabras, sin importar tildes, como «salario mínimo». Busca también en la traducción al castellano.',
          inputSchema: z.object({
            q: z.string().max(200).describe('Las palabras, como «salario mínimo».'),
            partidos,
            subtema: z
              .string()
              .max(100)
              .optional()
              .describe(
                'Solo en este subtema (id o nombre), contando también los extractos que lo tratan de pasada.',
              ),
            por_partido: porPartido,
            eleccion,
          }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ q, partidos, subtema, por_partido, eleccion }) =>
          run(SOURCE, () => buscarProgramas(eleccion, q, partidos, subtema, por_partido)),
      );
      s.registerTool(
        'ver_choque',
        {
          title: 'Dónde chocan',
          description:
            'Una pregunta de contraste, como «¿Qué hacer con el IRPF?», con la postura de cada partido y la cita de su programa que la justifica.',
          inputSchema: z.object({
            eje: z
              .string()
              .max(200)
              .describe(
                'Id de indice_elecciones, como «eje-irpf», o un trozo de la pregunta, como «IRPF».',
              ),
            partidos,
            citas_por_partido: porPartido.describe(
              'Cuántas citas como mucho de cada partido en cada postura.',
            ),
            eleccion,
          }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ eje, partidos, citas_por_partido, eleccion }) =>
          run(SOURCE, () => verChoque(eleccion, eje, partidos, citas_por_partido)),
      );
      s.registerTool(
        'ver_extracto',
        {
          title: 'Ver un extracto',
          description: 'Un extracto entero, con su sección, su página y las posturas que marca.',
          inputSchema: z.object({ id: z.string().max(40).describe('Como «pp-0123».'), eleccion }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ id, eleccion }) => run(SOURCE, () => verExtracto(eleccion, id)),
      );
      s.registerTool(
        'leer_programa',
        {
          title: 'Leer un programa',
          description:
            'Un programa entero tal cual, en su orden, por tramos. Sin desde, empieza por el principio y da también sus secciones.',
          inputSchema: z.object({
            partido: z
              .string()
              .max(80)
              .describe('Id de indice_elecciones, como «pp», o su nombre.'),
            desde: z
              .number()
              .int()
              .min(1)
              .optional()
              .describe('Orden del primer extracto: el siguiente del tramo anterior.'),
            palabras: z
              .number()
              .int()
              .min(500)
              .max(8000)
              .default(3000)
              .describe(
                'Tamaño aproximado del tramo. Si no cabe en la respuesta, llega más corto.',
              ),
            eleccion,
          }),
          annotations: READ_ONLY_LOCAL,
        },
        ({ partido, desde, palabras, eleccion }) =>
          run(SOURCE, () => leerPrograma(eleccion, partido, desde, palabras)),
      );
    },
  );
}
