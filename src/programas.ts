// Servidor MCP de los programas electorales: lo que propone cada partido con su texto literal y su
// página, ordenado por temas, las preguntas en que chocan y cada programa entero, con las
// candidaturas oficiales que lo llevan. Sirve una foto de programas-electorales
// (data/programas/<elección>.json, que genera scripts/programas.ts): un programa no cambia después
// de las elecciones.
import { z } from 'zod';
import { fabrica, fold, READ_ONLY_LOCAL, run, servidorHttp, SourceError } from './comun.ts';

const SOURCE =
  'Fuente: programas-electorales (github.com/Jamarlli/programas-electorales): las candidaturas proclamadas en el BOE, los resultados oficiales (de quién son los de cada elección, en el campo orden de ver_partidos) y los programas que publicó cada partido (de dónde sale cada uno, en ver_partidos). El texto de los programas es de cada partido. La traducción al castellano de los que están en otra lengua es automática y no tiene licencia propia. Titulares, clasificación y posturas están hechos con IA, los de 2026 por Programas 29N (CC BY 4.0).';

/**
 * Las elecciones con datos, de la más reciente a la más antigua (la primera es la de por defecto).
 * Cada una es un fichero de data/programas, con sus propios temas, preguntas e ids: no se mezclan.
 */
const ELECCIONES = [
  {
    id: 'generales-2026-11',
    nombre: 'Elecciones generales del 29 de noviembre de 2026',
    legislatura: 'XVI',
  },
  {
    id: 'generales-2023-07',
    nombre: 'Elecciones generales del 23 de julio de 2023',
    legislatura: 'XV',
  },
  {
    id: 'generales-2019-11',
    nombre: 'Elecciones generales del 10 de noviembre de 2019',
    legislatura: 'XIV',
  },
] as const;
type Eleccion = (typeof ELECCIONES)[number]['id'];
const CON_DATOS = `Elecciones con datos: ${ELECCIONES.map((e) => `${e.id} (${e.nombre})`).join('; ')}.`;
/** Para un error: en qué elección se ha buscado y cuáles hay. */
const enCual = (d: Datos) =>
  `Se ha buscado solo en ${d.eleccion.id}: cada elección tiene sus propios partidos, temas, preguntas e ids. ${CON_DATOS} Se elige con el parámetro eleccion.`;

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
      // No lo publica con su nombre: lleva el programa porque lo dice esta fuente (el partido, otro o la prensa).
      declarado: s.optional(),
      // Lleva el programa estatal de su partido sin que ninguna fuente lo diga: la nota que lo cuenta.
      estatal: s.optional(),
      // Una coalición con los programas de sus socios: cada uno es de su partido, no de ella.
      programas_socios: z
        .array(z.object({ partido: s, nombre: s, titulo: s, nota: s }))
        .optional(),
      anexos: z.array(s),
      // Cámara, circunscripción, votos y escaños de cada lista; votos null, si la fuente no los da.
      listas: z.array(z.tuple([z.enum(['congreso', 'senado']), s, n.nullable(), n])),
    }),
  ),
  // Los demás partidos con que los resultados oficiales suman los suyos (su agrupación).
  familia: z.array(s),
  // Los partidos de la foto que son socios suyos, si es una coalición y el BOE los nombra.
  partidos_socios: z.array(s),
};
const documento = {
  titulo: s,
  idioma: s,
  // De dónde sale («oficial (pp.es)», «copia en la Wayback Machine»…) y sus avisos.
  origen: s,
  publicacion: s,
  paginas: n.nullable(),
  fecha_descarga: s.nullable(),
  url_pdf: s,
  url_origen: s,
  url_web: s.nullable(),
  avisos: z.array(s),
};
const eleccionFoto = {
  id: s,
  nombre: s,
  legislatura: s,
  fecha: s,
  fecha_datos: s,
  fecha_programas: s,
  // La web con los programas (la de Programas 29N), donde cada extracto tiene su enlace, si la hay.
  web: s.nullable(),
  fuentes: z.array(z.object({ url: s, descripcion: s })),
};
const foto = z.object({
  eleccion: z.discriminatedUnion('resultados', [
    // Los del Ministerio del Interior.
    z.object({
      ...eleccionFoto,
      resultados: z.literal('provisional'),
      escrutado: z.object({ congreso: n, senado: n }),
    }),
    z.object({
      ...eleccionFoto,
      resultados: z.literal('definitivo'),
      fuente_resultados: s,
      escrutado: z.object({ congreso: z.null(), senado: z.null() }),
    }),
  ]),
  // Cada partido es un programa con las candidaturas del BOE que lo llevan, o una candidatura sin
  // programa; por escaños.
  partidos: z.array(
    z.union([
      z.object({
        ...partido,
        programa: z.object(documento),
        // Otros documentos suyos que lo completan, como el programa económico de Vox en 2019.
        otros_programas: z.array(z.object({ id: s, ...documento })).optional(),
        // Los partidos que nombra el BOE, si es una coalición con programa propio.
        socios: z.array(s).optional(),
      }),
      z.object({
        ...partido,
        sin_programa: z.object({ estado: s, nota: s, fuente: s }),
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
  // Id, programa (el id del partido o el de uno de sus otros_programas), orden en él, número de medida, ruta (índice en `rutas`), página del PDF,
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

/** Los programas de un partido: el suyo y, si los hay, los que lo completan. */
const suyos = (p: ConPrograma) => [{ id: p.id, ...p.programa }, ...(p.otros_programas ?? [])];
type Documento = ReturnType<typeof suyos>[number];

function indexa(f: Foto) {
  const conPrograma = f.partidos.filter(tienePrograma);
  const partidos = new Map(conPrograma.map((p) => [p.id, p]));
  const documentos = new Map(
    conPrograma.flatMap((p) => suyos(p).map((doc) => [doc.id, { doc, partido: p.id }] as const)),
  );
  const extractos = f.extractos.map(
    ([
      id,
      programa,
      _orden,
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
      ...exige(documentos.get(programa), 'el programa', programa),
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
      palabrasBuscables: enPalabras(`${texto} ${texto_es ?? ''} ${titular}`),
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
  return { ...f, extractos, choques, porId, porPartido };
}
type Datos = ReturnType<typeof indexa>;
type Extracto = Datos['extractos'][number];

const cargados = new Map<Eleccion, Promise<Datos>>();
// Cada elección pesa unos 7 MB: se lee la primera vez que se pide, no al arrancar.
function datos(id: Eleccion) {
  let p = cargados.get(id);
  if (!p) {
    p = import(`../data/programas/${id}.json`, { with: { type: 'json' } }).then(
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
/** El texto en palabras separadas por un espacio, para buscar en él desde el comienzo de una. */
const enPalabras = (texto: string) => ` ${palabrasDe(texto).join(' ')} `;

/**
 * Un partido por su id; si no, por su nombre corto; si no, por el id, las siglas o el nombre de una
 * de sus candidaturas («PSC» es el PSOE), y si no, por un trozo de un nombre. En ese orden: en 2019
 * «Unidas Podemos» es un partido y también el nombre de otras dos candidaturas.
 */
function resuelvePartido(d: Datos, escrito: string): Partido {
  const k = fold(escrito);
  const otros = (p: Partido) => [
    ...(tienePrograma(p) ? (p.otros_programas ?? []).map((x) => x.id) : []),
    ...p.candidaturas.flatMap((c) => [c.id, c.nombre, ...(c.siglas ? [c.siglas] : [])]),
  ];
  const casan = (nombres: (p: Partido) => string[], casa: (v: string) => boolean) =>
    d.partidos.filter((p) => nombres(p).some((v) => casa(fold(v))));
  const igual = (v: string) => v === k;
  // Por palabras enteras: «IU» no es «Espai CiU».
  const contiene = casan(
    (p) => [p.id, p.corto, ...otros(p)],
    (v) => enPalabras(v).includes(enPalabras(k)),
  );
  const porId = d.partidos.find((p) => p.id === escrito);
  if (porId) return porId;
  const casados =
    [casan((p) => [p.id, p.corto], igual), casan(otros, igual), contiene].find((ps) => ps.length) ??
    [];
  // En 2019 «Esquerra Republicana» es también una lista de Ibiza sin programa: que elija quien pregunta.
  const candidatos = casados.some(tienePrograma)
    ? casados
    : [...new Set([...contiene.filter(tienePrograma), ...casados])];
  const [unico, ...mas] = candidatos;
  if (unico && !mas.length) return unico;
  throw new SourceError(
    `${candidatos.length ? 'Hay varios partidos que casan' : 'No hay ningún partido que case'} con «${escrito}». Usa uno de estos ids: ${(candidatos.length ? candidatos : d.partidos).map((p) => `${p.id} (${p.corto})`).join(', ')}. ${enCual(d)}`,
  );
}

/**
 * Los partidos pedidos, por escaños (el mismo orden siempre), separados en los que tienen programa
 * y los que no; sin lista, todos los que tienen programa.
 */
function resuelvePartidos(d: Datos, escritos: string[] | undefined) {
  const ids = escritos && new Set(escritos.map((e) => resuelvePartido(d, e).id));
  const sin = ids ? d.partidos.filter((p) => ids.has(p.id)).filter(sinProgramaPropio) : [];
  // Una coalición sin programa común trae los de sus socios, cada uno con su nombre.
  for (const p of sin) for (const x of deSocios(p)) ids?.add(x.partido);
  const con = d.partidos.filter((p) => !ids || ids.has(p.id)).filter(tienePrograma);
  const fuera = d.partidos.length - con.length;
  return {
    con,
    sin,
    no_salen: ids
      ? undefined
      : `No salen ${fuera} de los ${d.partidos.length} partidos y coaliciones: aquí no hay programa suyo con texto. En indice_elecciones están todos, con su estado.`,
  };
}

/** Las coaliciones con otro nombre en que va de socio: lo dicen el BOE o los programas que llevan. */
function vaDeSocio(d: Datos, p: Partido) {
  return d.partidos
    .filter((q) => q !== p)
    .flatMap((q) =>
      q.candidaturas
        .filter(
          (c) =>
            q.partidos_socios.includes(p.id) ||
            c.programas_socios?.some((x) => x.partido === p.id),
        )
        .map((c) => ({
          partido: q.id,
          candidatura: c.siglas ?? c.nombre,
          congreso: c.congreso,
          senado: c.senado,
          diputados: c.diputados,
          senadores: c.senadores,
        })),
    );
}

const deSocios = (p: Partido) => p.candidaturas.flatMap((c) => c.programas_socios ?? []);

const sinPrograma = (sin: SinPrograma[]) =>
  sin.length
    ? {
        partidos: sin.map((p) => ({
          partido: p.id,
          nombre: p.corto,
          estado: p.sin_programa.estado,
          nota: p.sin_programa.nota,
          socios: p.socios.length ? p.socios : undefined,
          programas_socios: deSocios(p).length ? deSocios(p) : undefined,
        })),
        nota: 'No hay aquí programa suyo con texto; estado dice por qué («no-buscado» es que no se ha buscado, no que no lo tenga). Que una coalición no lo tenga no quiere decir que use el de un socio: el de cada socio es suyo, no de la coalición. Si lleva programas_socios, lo que sale aquí de esos partidos es de cada uno: no lo atribuyas a la coalición.',
      }
    : undefined;

/** Por id o nombre exactos; si no, por un trozo del nombre: «Cultura» no es «Agricultura». */
function resuelve<T extends { id: string }>(
  d: Datos,
  opciones: T[],
  nombre: (x: T) => string,
  escrito: string,
  que: string,
) {
  const k = fold(escrito);
  const exactos = opciones.filter((x) => fold(x.id) === k || fold(nombre(x)) === k);
  const candidatos = exactos.length
    ? exactos
    : // Desde el comienzo de una palabra: «mar» no es «primario».
      opciones.filter((x) =>
        [x.id, nombre(x)].some((v) => enPalabras(v).includes(enPalabras(escrito).trimEnd())),
      );
  const [unico, ...otros] = candidatos;
  if (unico && !otros.length) return unico;
  throw new SourceError(
    candidatos.length
      ? `Casan con «${escrito}» ${candidatos.length} ${que}: ${candidatos.map((x) => `${x.id} (${nombre(x)})`).join(', ')}.`
      : `No hay ${que} que casen con «${escrito}». Los ids están en indice_elecciones. ${enCual(d)}`,
  );
}

const resuelveSubtema = (d: Datos, escrito: string) =>
  resuelve(
    d,
    d.bloques.flatMap((b) => b.subtemas.map((st) => ({ ...st, bloque: b.nombre }))),
    (st) => st.nombre,
    escrito,
    'subtemas',
  );

const resuelveEje = (d: Datos, escrito: string) =>
  resuelve(d, d.ejes, (e) => e.pregunta, escrito, 'preguntas');

const RECORTE = 120;
function recorta(texto: string) {
  const w = texto.split(/\s+/);
  return w.length > RECORTE
    ? { texto: `${w.slice(0, RECORTE).join(' ')} […]`, recortado: true }
    : { texto };
}

// Un programa publicado solo como página web no tiene páginas que enlazar. Los del PNV son PDF, aunque
// su dirección no acabe en .pdf.
const urlPdf = ({ url_pdf }: Documento, pagina: number | null) =>
  pagina === null || !/\.pdf$|\/pdf\//i.test(url_pdf) ? url_pdf : `${url_pdf}#page=${pagina}`;
// En la web en el idioma del programa: la de castellano enseña la traducción.
const urlWeb = ({ url_web }: Documento, id: string) =>
  url_web === null ? undefined : `${url_web}#/e/${id}`;
// Lo que hay que saber del programa antes de citarlo (copia antigua, PDF que ha cambiado…).
const avisos = (docs: Documento[]) => {
  const todos = docs.flatMap((doc) => doc.avisos);
  return todos.length ? todos : undefined;
};
/** De qué documento sale, si no es del programa del partido sino de otro suyo. */
const deOtro = ({ doc, partido }: Extracto) => (doc.id === partido ? undefined : doc.titulo);

/** Un extracto para el asistente: el texto del partido y, aparte, lo que se ha puesto con IA. */
function ficha(e: Extracto, corto: boolean) {
  const original = corto ? recorta(e.texto) : { texto: e.texto };
  const traducido =
    e.texto_es === null ? undefined : corto ? recorta(e.texto_es) : { texto: e.texto_es };
  return {
    id: e.id,
    partido: e.partido,
    documento: deOtro(e),
    seccion: e.ruta.length ? e.ruta.join(' › ') : undefined,
    medida: e.numero ?? undefined,
    pagina: e.pagina,
    texto: original.texto,
    texto_es: traducido?.texto,
    recortado: original.recortado || traducido?.recortado,
    url_pdf: urlPdf(e.doc, e.pagina),
    url_web: urlWeb(e.doc, e.id),
    clasificacion_ia: {
      titular: e.titular,
      subtema: e.subtema,
      otros_subtemas: e.otros.length ? e.otros : undefined,
    },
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

function porPartidos(partidos: ConPrograma[], aciertos: Extracto[]) {
  const grupos = partidos.map((p) => ({
    p,
    fichas: aciertos.filter((e) => e.partido === p.id).map((e) => ficha(e, true)),
  }));
  const con = grupos.filter((g) => g.fichas.length);
  return {
    con,
    sin: grupos.filter((g) => !g.fichas.length).map((g) => g.p.id),
    salida: (cupo: number) =>
      con.map((g) => ({
        partido: g.p.id,
        nombre: g.p.corto,
        avisos: avisos(suyos(g.p)),
        total: g.fichas.length,
        extractos: g.fichas.slice(0, cupo),
      })),
  };
}

/** De quién son los resultados y si son definitivos. */
function resultados({ eleccion: e }: Datos) {
  if (e.resultados === 'definitivo')
    return {
      cuales: `los resultados definitivos de la ${e.fuente_resultados}`,
      quien: `la ${e.fuente_resultados}`,
    };
  return {
    cuales: `el escrutinio provisional del Ministerio del Interior: ${pct(e.escrutado.congreso)} % en el Congreso y ${pct(e.escrutado.senado)} % en el Senado`,
    quien: 'Interior',
  };
}

const orden = (d: Datos) =>
  `Por escaños de esta elección: diputados, después senadores y después votos al Congreso. Las cifras de cada partido suman las de las candidaturas que llevan su programa (ver_partidos da las de cada una, con ${resultados(d).cuales}). No son el total que da ${resultados(d).quien} para su agrupación, que puede juntar candidaturas con programas distintos (familia), y no cuentan las coaliciones que van aparte y en que es socio (socios): lo que saca una coalición no se suma a ninguno de sus socios. null es que ninguna candidatura con este programa se presenta a esa cámara, no que el partido no vaya en coalición. En el Senado no hay votos por candidatura. No es una valoración.`;
const pct = (x: number) => x.toLocaleString('es-ES');

/** La elección de cada respuesta: con su id se piden los siguientes pasos. */
const cual = (d: Datos) => ({ id: d.eleccion.id, nombre: d.eleccion.nombre });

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
      otros_programas: tienePrograma(p) ? p.otros_programas?.map((x) => x.titulo) : undefined,
      // Sus siglas del BOE pueden confundir («NC-BC, PODEMOS, IU, SUMAR» no es Podemos).
      nombre: tienePrograma(p) ? undefined : p.nombre,
      sin_programa: tienePrograma(p) ? undefined : p.sin_programa.estado,
      // Una coalición con un partido dentro no siempre está en su familia: el BOE dice quién va.
      socios: p.socios?.length ? p.socios : undefined,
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
    })),
  };
}

export async function verPartidos(id: Eleccion, partidos: string[]) {
  const d = await datos(id);
  const ids = new Set(partidos.map((e) => resuelvePartido(d, e).id));
  const conExtractos = <T extends { id: string }>({ id: programa, ...doc }: T) => ({
    ...doc,
    extractos: d.extractos.filter((e) => e.doc.id === programa).length,
  });
  const conSocias = (p: Partido) => {
    const suyas = vaDeSocio(d, p);
    return suyas.length ? suyas : undefined;
  };
  return {
    eleccion: cual(d),
    orden: orden(d),
    partidos: d.partidos
      .filter((p) => ids.has(p.id))
      .map((p) => ({
        ...p,
        candidaturas: p.candidaturas.map(({ listas: _, ...c }) => c),
        programa: tienePrograma(p) ? conExtractos({ id: p.id, ...p.programa }) : undefined,
        otros_programas: tienePrograma(p) ? p.otros_programas?.map(conExtractos) : undefined,
        familia: p.familia.length ? p.familia : undefined,
        de_socio_en: conSocias(p),
      })),
  };
}

/** Votos y escaños lista a lista: los de una circunscripción o los de unos partidos en todas. */
export async function verResultados(
  id: Eleccion,
  circunscripcion: string | undefined,
  partidos: string[] | undefined,
  camara: 'congreso' | 'senado' | undefined,
) {
  const d = await datos(id);
  if (circunscripcion === undefined && partidos === undefined)
    throw new SourceError('Di una circunscripción, unos partidos o las dos cosas.');
  const ids = partidos && new Set(partidos.map((e) => resuelvePartido(d, e).id));
  const todas = d.partidos.flatMap((p) =>
    p.candidaturas.flatMap((c) =>
      c.listas.map(([cam, circ, votos, escanos]) => ({
        partido: p.id,
        candidatura: c.siglas ?? c.nombre,
        camara: cam,
        circunscripcion: circ,
        votos,
        escanos,
      })),
    ),
  );
  let elegidas = todas;
  if (circunscripcion !== undefined) {
    const k = fold(circunscripcion);
    // Cada cámara por separado: Tenerife es una isla en el Senado y Santa Cruz de Tenerife en el Congreso.
    elegidas = (['congreso', 'senado'] as const).flatMap((cam) => {
      const suyas = todas.filter((l) => l.camara === cam);
      const exactas = suyas.filter((l) => fold(l.circunscripcion) === k);
      return exactas.length ? exactas : suyas.filter((l) => fold(l.circunscripcion).includes(k));
    });
    const nombres = [...new Set(todas.map((l) => l.circunscripcion))];
    if (!elegidas.length)
      throw new SourceError(
        `No hay ninguna circunscripción que case con «${circunscripcion}». Son: ${nombres.sort((a, b) => a.localeCompare(b, 'es')).join(', ')}. ${enCual(d)}`,
      );
  }
  const listas = elegidas
    .filter((l) => (!ids || ids.has(l.partido)) && (!camara || l.camara === camara))
    .sort((a, b) => b.escanos - a.escanos || (b.votos ?? 0) - (a.votos ?? 0));
  const coaliciones = d.partidos.filter((p) => ids?.has(p.id)).flatMap((p) => vaDeSocio(d, p));
  const aparte = coaliciones.length
    ? `Los partidos pedidos van además de socios en coaliciones con otro nombre, que no están aquí: ${[...new Set(coaliciones.map((c) => c.partido))].join(', ')}. Pídelas por su id.`
    : undefined;
  if (!listas.length)
    throw new SourceError(
      `No hay ninguna lista con ese nombre en esa cámara y circunscripción. ${aparte ?? 'No quiere decir que no se presentara en coalición: mira ver_partidos.'}`,
    );
  const enUna = (cam: 'congreso' | 'senado') => {
    const suyas = listas.filter((l) => l.camara === cam);
    const donde = [...new Set(suyas.map((l) => l.circunscripcion))].sort((a, b) =>
      a.localeCompare(b, 'es'),
    );
    return donde.length
      ? donde.map((circ) => ({
          circunscripcion: circ,
          listas: suyas
            .filter((l) => l.circunscripcion === circ)
            .map(({ partido, candidatura, votos, escanos }) => ({
              partido,
              candidatura,
              votos,
              escanos,
            })),
        }))
      : undefined;
  };
  const respuesta = {
    eleccion: cual(d),
    resultados: `Son ${resultados(d).cuales}. En cada circunscripción, por escaños y votos. votos null es que la fuente no los da (en el Senado se vota a personas y no hay votos por lista), no que no tuviera. Si falta una cámara, no hay en ella listas que casen con lo pedido.`,
    aparte,
    congreso: enUna('congreso'),
    senado: enUna('senado'),
  };
  if (tamano(respuesta) > PRESUPUESTO)
    throw new SourceError(
      `Son ${listas.length} listas y no caben en una respuesta. Pide menos partidos, una sola cámara o una circunscripción.`,
    );
  return respuesta;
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
  const r = porPartidos(pedidos.con, aciertos);
  return conCupo(porPartido, (cupo, aviso) => ({
    eleccion: cual(d),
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
    no_salen: pedidos.no_salen,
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
  // «F-35» se busca seguido, y lo que acaba en una sola letra o cifra, como palabra entera: «I+D».
  const terminos = q
    .split(/\s+/)
    .map(enPalabras)
    .filter((t) => t.trim())
    .map((t) => (/ .$/u.test(t.trimEnd()) ? t : t.trimEnd()));
  if (!terminos.length) throw new SourceError('Escribe alguna palabra que buscar.');
  const st = subtema === undefined ? undefined : resuelveSubtema(d, subtema);
  const aciertos = d.extractos.filter(
    (e) =>
      (!st || e.subtema === st.id || e.otros.includes(st.id)) &&
      terminos.every((t) => e.palabrasBuscables.includes(t)),
  );
  if (!aciertos.length)
    throw new SourceError(
      `Ningún extracto contiene todas estas palabras: «${q}». Prueba con menos palabras, con la sigla o un sinónimo («SMI» por «salario mínimo»), sin filtros o con que_dice. Que no salga no quiere decir que un partido no lo proponga con otras palabras.`,
    );
  const r = porPartidos(pedidos.con, aciertos);
  return conCupo(porPartido, (cupo, aviso) => ({
    eleccion: cual(d),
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
    no_salen: pedidos.no_salen,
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
  const { con: pedidos, sin: sinProg, no_salen } = resuelvePartidos(d, partidos);
  const marcas = d.choques.filter((c) => c.eje.id === e.id);
  const deUno = (posicion: string, p: ConPrograma) =>
    marcas
      .filter((c) => c.posicion.id === posicion && c.extracto.partido === p.id)
      .map(({ extracto: x, cita, cita_es }) => ({
        texto: cita,
        texto_es: cita_es ?? undefined,
        extracto: x.id,
        documento: deOtro(x),
        pagina: x.pagina,
        url_pdf: urlPdf(x.doc, x.pagina),
        url_web: urlWeb(x.doc, x.id),
      }));
  const posiciones = e.posiciones.map((pos) => ({
    ...pos,
    partidos: pedidos
      .map((p) => ({
        partido: p.id,
        nombre: p.corto,
        avisos: avisos(suyos(p)),
        citas: deUno(pos.id, p),
      }))
      .filter((g) => g.citas.length),
  }));
  const conPostura = new Set(posiciones.flatMap((pos) => pos.partidos.map((g) => g.partido)));
  const sin = pedidos.filter((p) => !conPostura.has(p.id)).map((p) => p.id);
  return conCupo(citas, (cupo, aviso) => ({
    eleccion: cual(d),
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
    no_salen,
  }));
}

export async function verExtracto(id: Eleccion, extracto: string) {
  const d = await datos(id);
  const e = d.porId.get(extracto);
  if (!e) throw new SourceError(`No hay extracto ${extracto}. ${enCual(d)}`);
  const posturas = d.choques
    .filter((c) => c.extracto.id === extracto)
    .map((c) => ({ pregunta: c.eje.pregunta, posicion: c.posicion.nombre }));
  return {
    eleccion: cual(d),
    ...ficha(e, false),
    avisos: avisos([e.doc]),
    posturas_ia: posturas.length ? posturas : undefined,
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
      `${p.corto} no tiene programa con texto en estos datos de ${d.eleccion.id} (${p.sin_programa.estado}). ${p.sin_programa.nota}${deSocios(p).length ? ` Pide el de uno de sus socios: ${deSocios(p).map((x) => `${x.partido} (${x.nombre})`).join(', ')}.` : ''}`,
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
    // Un tramo es de un solo documento: el siguiente empieza en el otro.
    if (pedido[0] && (cuenta >= palabras || e.doc !== pedido[0].doc)) break;
    pedido.push(e);
    cuenta += e.palabras;
  }
  const secciones =
    desde === undefined
      ? todos.reduce<
          { seccion: string | undefined; desde: number; pagina: number | null; palabras: number }[]
        >((acc, e, i) => {
          // Lo que va antes del primer encabezado (título, presentación) no tiene sección.
          const partes = [deOtro(e), ...e.ruta.slice(0, 2)].filter((x) => x !== undefined);
          const seccion = partes.length ? partes.join(' › ') : undefined;
          const previo = acc.at(-1);
          if (previo && previo.seccion === seccion) previo.palabras += e.palabras;
          else acc.push({ seccion, desde: i + 1, pagina: e.pagina, palabras: e.palabras });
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
    const doc = tramo[0]?.doc;
    if (!doc) throw new Error('Tramo vacío');
    const hasta = inicio + tramo.length - 1;
    return {
      eleccion: cual(d),
      partido: p.id,
      titulo: doc.titulo,
      fuente: doc.origen,
      url_pdf: doc.url_pdf,
      url_origen: doc.url_origen,
      avisos: avisos([doc]),
      total_extractos: todos.length,
      secciones,
      desde: inicio,
      hasta,
      ids: tramo.map((e) => e.id),
      siguiente: hasta < todos.length ? hasta + 1 : null,
      texto: md.join('\n'),
    };
  });
}

const INSTRUCTIONS = `Programas electorales en España: lo que propone cada partido, con su texto literal y la página del PDF, ordenado por temas; las preguntas en que chocan («Dónde chocan»), y cada programa entero.
- Elige elecciones con eleccion; por defecto, las más recientes (${ELECCIONES[0].id}). ${CON_DATOS} Cada elección tiene sus propios partidos, temas, preguntas e ids: el mismo id («psoe-0001») es otro texto en otra elección, así que pasa siempre eleccion si no es la de por defecto. Para comparar elecciones, pregunta en cada una por separado, y no des por iguales dos temas o dos preguntas porque se llamen igual. indice_elecciones da las elecciones con datos y, de la elegida, los partidos por escaños, los temas y subtemas y las preguntas.
- Están todas las candidaturas proclamadas en el BOE, ninguna más. Cada partido es un programa con las candidaturas que lo llevan (el del PSOE lo llevan también el PSC, el PSdeG…); las que no tienen programa salen solas, con su estado. Las que se presentan con programas distintos van por separado, aunque los resultados oficiales las sumen (familia).
- Dónde se presenta cada candidatura, de dónde sale su programa, sus avisos y los socios de una coalición: ver_partidos. Para «qué dice X en tal sitio», mira qué candidatura de X, de su familia o de una coalición con X entre sus socios (el BOE los da con otro nombre o en otra lengua: «FRONT AMPLI») se presenta allí y usa su programa, o di que no tiene. Si no la encuentras, di que no la ves en estos datos, no que X no se presenta.
- Escaños y votos: lee orden. No cuentan las coaliciones que van aparte y en que el partido es socio: están en de_socio_en de ver_partidos (solo las que el BOE dice de quién son: de Navarra Suma, en 2019, no lo dice); míralas antes de decir cuántos sacó o si se presentó, y pídelas con ver_partidos para saber qué programa llevan. null es que ninguna candidatura con ese programa va a esa cámara, no que falte el dato. declarado: la candidatura no publica programa con su nombre y lleva ese porque lo dice la fuente que va ahí (ella, otro partido o la prensa); dilo así. estatal: lleva el programa estatal de su partido porque no consta uno propio, pero ninguna fuente de la época dice que lo usara; dilo así, con su nota, y no lo des por declarado.
- Votos y escaños por provincia o isla: ver_resultados.
- Las que no tienen programa llevan un estado: «no-encontrado» es que se ha buscado y no aparece; «no-buscado», que todavía no se ha buscado y no se sabe si lo publicó. Los demás dicen que lo hay o lo hubo, pero su texto no está aquí: «solo-web», «papel», «anunciado», «existe-sin-copia», «sin-copia-oficial» y «pdf-sin-procesar»; la nota lo cuenta. Solo de una «no-encontrado» puedes decir que no consta programa.
- Antes de citar, mira avisos: dicen si el texto es de una copia antigua, si es solo un resumen o si el PDF ha cambiado.
- Un partido puede traer además otros_programas (Vox, en ${ELECCIONES[2].id}, su programa económico): sus extractos salen con los del partido y llevan documento. Al citarlos, di de cuál son.
- Para un tema: que_dice con un subtema. Para algo concreto: buscar_programas. Para comparar posturas: ver_choque. Para citar entero: ver_extracto. Para leer un programa de principio a fin: leer_programa, tramo a tramo con siguiente.
- No atribuyas a una coalición sin programa el de uno de sus socios: di que no tiene y, si sirve, enseña el del socio como del socio. Con programas_socios, la coalición trae los programas de sus socios: di «EH Bildu propone…» o «ERC propone…», nunca «la coalición propone…», y si chocan, enseña las dos posturas.
- Cita solo texto (o la cita de ver_choque), que es literal del partido; di el partido y la página y enlaza url_pdf (o url_web, si está). La cita de una postura puede diferir del texto en marcas de formato (*, _, comillas, espacios).
- titular y subtema (clasificacion_ia) y las posturas están hechos con IA: orientan y pueden fallar. No los presentes como palabras del partido.
- texto_es es una traducción automática revisada de los programas en catalán, valenciano o gallego: úsala para entender, pero cita el original.
- buscar_programas busca palabras, no ideas: si no sale o sale poco, prueba con la sigla («SMI» y «salario mínimo») y con que_dice.
- Que un partido no salga en un subtema, en una búsqueda o en una pregunta no significa que esté en contra: su programa no lo dice así o no está clasificado ahí. Dilo.
- Todos los partidos reciben el mismo cupo en cada respuesta; van por escaños, que no es una valoración. No recomiendes partidos.
- Para contrastar un programa con lo que hizo después el partido, si tienes el servidor del Congreso, sus votaciones de la legislatura de esas elecciones (indice_elecciones la da). Van por grupo parlamentario, no por partido.
${SOURCE}`;

const eleccion = z
  .enum(
    ELECCIONES.map((e) => e.id),
    { error: `No hay datos de esa elección. ${CON_DATOS}` },
  )
  .default(ELECCIONES[0].id)
  .describe(
    `${CON_DATOS} Por defecto, las más recientes. Los temas, preguntas e ids de una no valen en otra.`,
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

/** Un servidor nuevo con todas las herramientas. */
export const crearServidor = fabrica(
  { name: 'programas-electorales', title: 'Programas electorales' },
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
          'De cada partido: sus candidaturas oficiales con dónde se presenta cada una y sus escaños, su programa (de dónde sale y sus avisos) o, si no lo tiene, su estado y los socios de la coalición; y las coaliciones con otro nombre en que va de socio.',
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
      'ver_resultados',
      {
        title: 'Ver resultados',
        description:
          'Votos y escaños de cada lista: todas las de una provincia o isla, o las de unos partidos en todas.',
        inputSchema: z.object({
          circunscripcion: z
            .string()
            .max(80)
            .optional()
            .describe(
              'Provincia, isla, Ceuta o Melilla. En el Senado, Canarias y Baleares votan por islas.',
            ),
          partidos,
          camara: z.enum(['congreso', 'senado']).optional().describe('Sin ella, las dos.'),
          eleccion,
        }),
        annotations: READ_ONLY_LOCAL,
      },
      ({ circunscripcion, partidos, camara, eleccion }) =>
        run(SOURCE, () => verResultados(eleccion, circunscripcion, partidos, camara)),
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
          'Extractos que contienen todas las palabras, sin importar tildes, como «salario mínimo». Busca también en la traducción al castellano y en el titular, que está hecho con IA. No conoce siglas ni sinónimos: prueba también «SMI», o que_dice con el subtema.',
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

export const createProgramasMcp = () => servidorHttp(crearServidor);
