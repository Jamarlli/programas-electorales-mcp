// Genera data/programas/<elección>.json, la foto de los programas electorales que sirve el servidor
// MCP, a partir del repositorio programas-electorales (una carpeta por elección): los programas no
// cambian después de las elecciones, así que no se consultan en cada llamada.
//
//   npm run datos generales-2026-11
//   npm run datos generales-2023-07 ../programas-electorales/generales-2023-07
//
// Sin carpeta, la lee de GitHub en el commit fijado; con una carpeta, de ahí (para probar datos
// nuevos antes de publicarlos).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const COMMIT = '3d0efd7a31e0105a0142f1f4e5fbfcd0ce8d65ee';
const [eleccion, carpeta] = process.argv.slice(2);
if (!eleccion) throw new Error('Uso: node programas.ts <elección> [carpeta de la elección]');

async function lee(fichero: string) {
  if (carpeta) return readFileSync(join(carpeta, fichero), 'utf8');
  const url = `https://raw.githubusercontent.com/Jamarlli/programas-electorales/${COMMIT}/${eleccion}/${fichero}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} respondió ${response.status}`);
  return response.text();
}
const json = async (fichero: string) => JSON.parse(await lee(fichero));
const jsonl = async (fichero: string) =>
  (await lee(fichero))
    .split('\n')
    .filter(Boolean)
    .map((linea) => JSON.parse(linea));

interface Programa {
  id: string;
  titulo: string;
  corto: string;
  idioma: string | null;
  publicacion: string;
  paginas: number | null;
  fecha_descarga: string | null;
  url_pdf: string | null;
  url_origen: string | null;
  url_web: string | null;
  origen: string | null;
  extractos: number;
  avisos: string[];
}
interface Candidatura {
  id: string;
  nombre: string;
  siglas: string | null;
  agrupacion_interior: { congreso: string | null; senado: string | null };
  // Solo si los resultados son de la Junta Electoral Central: la formación con que suma sus votos.
  agrupacion_jec?: string | null;
  socios_boe: string[];
  programas: {
    programa: string;
    papel: 'base' | 'anexo' | 'socio';
    relacion: 'propio' | 'declarado' | 'estatal' | 'socio';
    fuente: string;
    nota?: string;
  }[];
  sin_programa: { estado: string; nota: string; fuente: string } | null;
  resultados: { diputados: number | null; votos_congreso: number | null; senadores: number | null };
  listas: {
    camara: 'congreso' | 'senado';
    circunscripcion: string;
    votos: number | null;
    escanos: number | null;
  }[];
}

const datosEleccion = await json('eleccion.json');
const programas = new Map<string, Programa>(
  (await json('programas.json')).map((p: Programa) => [p.id, p]),
);
const candidaturas: Candidatura[] = await json('candidaturas.json');
const { bloques, ejes } = await json('temas.json');

// Cada partido del MCP es un programa con las candidaturas del BOE que lo llevan como base (el del
// PSOE, con el PSC, el PSdeG…); una candidatura sin programa va sola. Así cada candidatura sale una
// vez, y las que se presentan con programas distintos van por separado.
const grupos = new Map<string, Candidatura[]>();
for (const c of candidaturas) {
  const base = c.programas.find((v) => v.papel === 'base')?.programa ?? c.id;
  // Sin programa va por su id: si coincidiera con el de un programa, se lo atribuiría.
  if (base === c.id && !c.programas.some((v) => v.papel === 'base') && programas.has(c.id))
    throw new Error(`${c.id}: sin programa, pero hay un programa con su id`);
  grupos.set(base, [...(grupos.get(base) ?? []), c]);
}
// La candidatura que da nombre al programa, primero; las demás, por escaños.
for (const [id, cs] of grupos)
  cs.sort(
    (a, b) =>
      Number(b.id === id) - Number(a.id === id) ||
      cmp(b.resultados.diputados, a.resultados.diputados) ||
      cmp(b.resultados.senadores, a.resultados.senadores),
  );
// null es que no se presenta en esa cámara: no se publica como cero, pero para ordenar no saca nada.
function cmp(a: number | null, b: number | null) {
  return (a ?? 0) - (b ?? 0);
}
function suma(cs: Candidatura[], k: keyof Candidatura['resultados']) {
  const n = cs.map((c) => c.resultados[k]).filter((x) => x !== null);
  return n.length ? n.reduce((t, x) => t + x, 0) : null;
}
const PUBLICACION: Record<string, string> = {
  publicado: 'publicado',
  anunciado: 'anunciado, sin texto publicado',
  retirado: 'retirado de la web del partido',
  'sin-copia-oficial': 'sin copia oficial',
};
const donde = (c: Candidatura, camara: string) =>
  c.listas
    .filter((l) => l.camara === camara)
    .map((l) => l.circunscripcion)
    .join(', ') || undefined;

// Cómo lleva el programa una candidatura que no lo publica con su nombre: lo dice una fuente, o es el
// estatal de su partido sin que ninguna lo diga.
function vinculo(c: Candidatura) {
  const base = c.programas.find((v) => v.papel === 'base');
  if (!base || base.relacion === 'propio') return {};
  if (base.relacion === 'declarado') return { declarado: base.fuente };
  if (base.relacion !== 'estatal' || !base.nota)
    throw new Error(`${c.id}: vínculo «${base.relacion}» desconocido o sin nota`);
  return { estatal: base.nota };
}

// Los programas de los socios de una coalición: siguen siendo de cada uno, no de ella.
function deSocios(c: Candidatura) {
  const vinculos = c.programas.filter((v) => v.papel === 'socio');
  if (!vinculos.length) return {};
  return {
    programas_socios: vinculos.map((v) => {
      const p = programas.get(v.programa);
      if (!p?.extractos || !v.nota)
        throw new Error(`${c.id}: el programa del socio ${v.programa} no tiene texto o nota`);
      return { partido: p.id, nombre: p.corto, titulo: p.titulo, nota: v.nota };
    }),
  };
}

// Un programa con texto, como lo sirve el servidor.
function documento(p: Programa) {
  // Lo que el servidor exige como texto: si falta, que falle aquí y no al cargar la foto. La URL de la
  // web, solo si esa elección tiene una web con los programas.
  if ([p.idioma, p.url_pdf, p.url_origen, p.origen].some((x) => typeof x !== 'string'))
    throw new Error(`${p.id}: al programa le falta idioma, una URL u origen`);
  if (p.url_web && !datosEleccion.web)
    throw new Error(`${p.id}: url_web no casa con la web de la elección`);
  return {
    titulo: p.titulo,
    idioma: p.idioma,
    origen: p.origen,
    publicacion: PUBLICACION[p.publicacion],
    paginas: p.paginas,
    fecha_descarga: p.fecha_descarga,
    url_pdf: p.url_pdf,
    url_origen: p.url_origen,
    url_web: p.url_web,
    avisos: p.avisos,
  };
}

// Los anexos con texto (Vox en 2019, su programa económico): son del partido, con su propio PDF.
function anexosConTexto(cs: Candidatura[]) {
  const ids = new Set(
    cs.flatMap((c) => c.programas.filter((v) => v.papel === 'anexo').map((v) => v.programa)),
  );
  const otros = [...ids].map((id) => programas.get(id)).filter((p) => p !== undefined);
  return otros.filter((p) => p.extractos).map((p) => ({ id: p.id, ...documento(p) }));
}

const partidos = [...grupos].map(([id, cs]) => {
  const p = programas.get(id);
  if (p && !p.extractos) throw new Error(`${id}: el programa base no tiene texto`);
  const otros = anexosConTexto(cs);
  if (otros.length && !p) throw new Error(`${id}: anexos con texto sin programa base`);
  const propia = cs.find((c) => c.id === id);
  if (!propia) throw new Error(`${id}: ninguna candidatura del BOE es la del programa`);
  if (!p && !propia.sin_programa) throw new Error(`${id}: sin programa y sin decir por qué`);
  return {
    id,
    corto: p?.corto ?? propia.siglas ?? propia.nombre,
    nombre: propia.nombre,
    diputados: suma(cs, 'diputados'),
    senadores: suma(cs, 'senadores'),
    votos: suma(cs, 'votos_congreso'),
    candidaturas: cs.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      siglas: c.siglas,
      congreso: donde(c, 'congreso'),
      senado: donde(c, 'senado'),
      diputados: c.resultados.diputados,
      senadores: c.resultados.senadores,
      votos: c.resultados.votos_congreso,
      ...vinculo(c),
      ...deSocios(c),
      // Cámara, circunscripción, votos y escaños de cada lista.
      listas: c.listas.map((l) => [l.camara, l.circunscripcion, l.votos, l.escanos]),
      anexos: c.programas
        .filter((v) => v.papel === 'anexo')
        .map((v) => {
          const a = programas.get(v.programa);
          if (!a || !Object.hasOwn(PUBLICACION, a.publicacion))
            throw new Error(`${c.id}: el anexo ${v.programa} no existe o no se sabe cómo está`);
          return `${a.titulo} (${PUBLICACION[a.publicacion]})`;
        }),
    })),
    programa: p && documento(p),
    otros_programas: otros.length ? otros : undefined,
    sin_programa: p ? undefined : propia.sin_programa,
    // También los de una coalición con programa propio: sus escaños no están en los de sus socios.
    socios: p && !propia.socios_boe.length ? undefined : propia.socios_boe,
    // Para «la familia»: las agrupaciones con que Interior o la Junta Electoral suman sus resultados.
    agrupaciones: cs.flatMap((c) => [
      ...Object.entries(c.agrupacion_interior)
        .filter(([, a]) => a)
        .map(([camara, a]) => `${camara}:${a}`),
      ...(c.agrupacion_jec ? [`jec:${c.agrupacion_jec}`] : []),
    ]),
  };
});
const anexos = new Set(partidos.flatMap((p) => p.otros_programas?.map((x) => x.id) ?? []));
for (const p of programas.values())
  if (p.extractos && !grupos.has(p.id) && !anexos.has(p.id))
    throw new Error(`${p.id}: ninguna candidatura lo lleva`);

// Por escaños de esa elección: diputados, senadores y votos al Congreso.
partidos.sort(
  (a, b) =>
    cmp(b.diputados, a.diputados) ||
    cmp(b.senadores, a.senadores) ||
    cmp(b.votos, a.votos) ||
    a.corto.localeCompare(b.corto, 'es'),
);

// Qué partidos de la foto son los socios que nombra el BOE: los que se llaman igual, más estos, que el
// BOE escribe de otra forma. null: se llama igual, pero es otro.
const ALIAS: Record<string, string | null> = {
  'generales-2026-11 FRONT AMPLI': 'fa',
  // Compromís amb Formentera, no el valenciano.
  'generales-2026-11 COMPROMÍS': null,
  'generales-2023-07 EV': 'espana-vaciada',
  // El programa de Unidas Podemos es el de Podemos.
  'generales-2019-11 PODEMOS': 'up',
};
const plano = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function sociosEnLaFoto(p: (typeof partidos)[number]) {
  const ids = (p.socios ?? []).flatMap((socio) => {
    const alias = ALIAS[`${eleccion} ${socio}`];
    if (alias !== undefined) return alias ?? [];
    return partidos
      .filter((q) =>
        [q.id, q.corto, q.nombre, ...q.candidaturas.map((c) => c.siglas ?? c.nombre)].some(
          (x) => plano(x) === plano(socio),
        ),
      )
      .map((q) => q.id);
  });
  for (const id of ids)
    if (!partidos.some((q) => q.id === id)) throw new Error(`${p.id}: el socio ${id} no existe`);
  return ids.filter((id) => id !== p.id);
}

const familia = (p: (typeof partidos)[number]) =>
  partidos
    .filter((q) => q !== p && q.agrupaciones.some((a) => p.agrupaciones.includes(a)))
    .map((q) => q.id);

// La sección de cada extracto se repite mucho: va una vez en `rutas` y el extracto lleva su índice.
const rutas: string[][] = [];
const indice = new Map<string, number>();
const extractos = (await jsonl('extractos.jsonl')).map((e) => {
  const clave = JSON.stringify(e.ruta);
  if (!indice.has(clave)) {
    indice.set(clave, rutas.length);
    rutas.push(e.ruta);
  }
  return [
    e.id,
    e.partido,
    e.orden,
    e.numero,
    indice.get(clave),
    e.pagina,
    e.palabras,
    e.texto,
    e.texto_es,
    e.titular,
    e.subtema,
    e.otros_subtemas,
  ];
});
const choques = (await jsonl('choques.jsonl')).map((c) => [
  c.eje,
  c.posicion,
  c.extracto,
  c.cita,
  c.cita_es,
]);

const out = new URL('../data/programas/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(
  new URL(`${eleccion}.json`, out),
  JSON.stringify({
    eleccion: datosEleccion,
    partidos: partidos.map((p) => {
      const { agrupaciones: _, ...resto } = p;
      return { ...resto, familia: familia(p), partidos_socios: sociosEnLaFoto(p) };
    }),
    bloques,
    ejes,
    rutas,
    extractos,
    choques,
  }),
);
console.log(
  `${eleccion}: ${partidos.length} partidos, ${extractos.length} extractos, ${choques.length} posturas`,
);
