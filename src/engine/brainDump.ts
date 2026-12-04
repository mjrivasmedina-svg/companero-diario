import { AdaptiveMemory, MentalLoad, Task, TaskCategory, TaskStatus } from '../types/domain.ts';
import { createUid } from '../utils/time.ts';
import { isHighFrictionTask } from './adaptiveMemory.ts';

export interface BrainDumpParsedItem {
  titulo: string;
  categoria: TaskCategory;
  carga_mental: MentalLoad;
  duracion_estimada_min: number;
  primer_micro_paso: string;
  estado: TaskStatus;
  urgente: boolean;
  prioridad: number;
}

const ACTION_VERBS_REGEX =
  /^(llamar|enviar|mandar|escribir|pagar|comprar|revisar|abrir|terminar|hacer|preparar|agendar|pedir|limpiar|ordenar|sacar|responder|cotizar|leer|armar|subir|descargar|buscar|ir|reservar|confirmar|editar)\b/i;

const HIGH_LOAD_KEYWORDS =
  /(informe|declaraci[oó]n|impuestos|contrato|presupuesto|presentaci[oó]n|tesis|planificar|dise[nñ]ar|programar|estudiar|contabilidad|tr[aá]mite|factura)/i;

const LOW_LOAD_KEYWORDS =
  /(llamar|mandar|enviar|whatsapp|correo|email|agua|basura|comprar|pagar|transferir|confirmar|pedir|anotar|ordenar escritorio)/i;

function capitalizeFirst(text: string): string {
  const clean = text.trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function inferMicroStep(titulo: string, highFriction: boolean = false): string {
  const lower = titulo.toLowerCase();

  if (/(llamar|tel[eé]fono|contactar|pedir hora)/i.test(lower)) {
    return highFriction
      ? 'Abre el contacto en el teléfono y deja la pantalla lista'
      : 'Busca el número del contacto y ten la mano sobre el botón de llamar';
  }
  if (/(correo|email|mail|responder|mensaje|whatsapp|enviar|mandar)/i.test(lower)) {
    return highFriction
      ? 'Abre el borrador del mensaje y escribe solo el saludo'
      : 'Abre el correo o chat y escribe la primera línea sin buscar perfección';
  }
  if (/(pagar|transferir|banco|cuenta|boleta|factura)/i.test(lower)) {
    return 'Abre la app del banco o busca el monto exacto en 30 segundos';
  }
  if (/(informe|documento|escribir|redactar|presentaci[oó]n|plan|propuesta|tesis)/i.test(lower)) {
    return highFriction
      ? 'Crea el archivo en blanco y escribe únicamente el título'
      : 'Abre el documento y anota tres palabras clave de lo que va primero';
  }
  if (/(limpiar|ordenar|lavar|cocina|pieza|escritorio|basura)/i.test(lower)) {
    return 'Pon un cronómetro de 2 minutos y recoge solo 5 objetos visibles';
  }
  if (/(comprar|supermercado|farmacia|feria)/i.test(lower)) {
    return 'Anota los primeros 3 artículos indispensables en una nota rápida';
  }
  if (/(revisar|leer|estudiar|analizar)/i.test(lower)) {
    return 'Abre el archivo o libro y lee solo el primer párrafo';
  }

  return highFriction
    ? `Dedica solo 90 segundos a preparar lo mínimo para: ${titulo}`
    : `Deja sobre la mesa o pantalla el primer elemento para: ${titulo}`;
}

export function generateSmallerMicroStep(task: Pick<Task, 'titulo' | 'primer_micro_paso'>): string {
  const lower = task.titulo.toLowerCase();
  if (/(informe|documento|escribir|redactar|presentaci[oó]n|propuesta)/i.test(lower)) {
    return 'Solo abre el archivo y escribe una frase imperfecta de cinco palabras';
  }
  if (/(llamar|contactar|pedir hora)/i.test(lower)) {
    return 'Solo busca el número y cópialo en el marcador sin marcar todavía';
  }
  if (/(pagar|banco|factura|tr[aá]mite)/i.test(lower)) {
    return 'Solo entra a la página o app y deja la sesión iniciada';
  }
  if (/(ordenar|limpiar|escritorio|pieza)/i.test(lower)) {
    return 'Solo toma una sola cosa fuera de lugar y déjala donde corresponde';
  }
  return `Haz únicamente los primeros 60 segundos de "${task.titulo}" y luego decide si sigues`;
}

function splitMixedUtterance(rawText: string): string[] {
  const normalized = rawText
    .replace(/\r?\n+/g, '; ')
    .replace(/\s+(y también|además|y además|luego también|por otro lado)\s+/gi, '; ')
    .replace(/\s*,\s*/g, '; ')
    .trim();

  const coarseParts = normalized
    .split(/\s*[.;]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  const finalParts: string[] = [];
  for (const part of coarseParts) {
    // Separa "... y <verbo de acción> ..." sin romper frases como "pan y leche"
    const words = part.split(/\s+y\s+/i);
    if (words.length <= 1) {
      finalParts.push(part);
      continue;
    }

    let acc = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = words[i].trim();
      const firstToken = candidate.replace(/^(tengo que|hay que|debo|necesito)\s+/i, '');
      if (ACTION_VERBS_REGEX.test(firstToken) || /^(mañana|hoy|urgente)\b/i.test(candidate)) {
        finalParts.push(acc.trim());
        acc = candidate;
      } else {
        acc = `${acc} y ${candidate}`;
      }
    }
    if (acc.trim()) finalParts.push(acc.trim());
  }

  return finalParts
    .map((s) =>
      s
        .replace(/^(ah|eh|mm|bueno|oye|porfa|anota|recuerda|tengo que|hay que|debo|necesito)\s+/gi, '')
        .trim()
    )
    .filter((s) => s.length >= 2);
}

export function parseBrainDumpLocal(
  rawText: string,
  memory: AdaptiveMemory
): BrainDumpParsedItem[] {
  const fragments = splitMixedUtterance(rawText);
  if (fragments.length === 0) return [];

  return fragments.map((frag) => {
    const isTomorrow = /\bma[nñ]ana\b/i.test(frag);
    const isUrgent = /\b(urgente|hoy mismo|ahora|prioridad|importante|vence hoy)\b/i.test(frag);
    const explicitAnchor = /\b(tarea ancla|ancla|foco principal)\b/i.test(frag);

    const cleanedTitle = capitalizeFirst(
      frag
        .replace(/\b(para ma[nñ]ana|ma[nñ]ana|urgente|hoy mismo|como tarea ancla|tarea ancla)\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim() || frag
    );

    const highFriction = isHighFrictionTask(memory, cleanedTitle);

    let carga_mental: MentalLoad = 'MEDIA';
    let duracion_estimada_min = 25;

    if (HIGH_LOAD_KEYWORDS.test(cleanedTitle)) {
      carga_mental = 'ALTA';
      duracion_estimada_min = 45;
    } else if (LOW_LOAD_KEYWORDS.test(cleanedTitle)) {
      carga_mental = 'BAJA';
      duracion_estimada_min = 10;
    }

    const explicitMinMatch = frag.match(/(\d{1,3})\s*(min|minutos|m)\b/i);
    if (explicitMinMatch) {
      const parsedMin = Number(explicitMinMatch[1]);
      if (Number.isFinite(parsedMin) && parsedMin >= 5 && parsedMin <= 180) {
        duracion_estimada_min = parsedMin;
      }
    }

    const categoria: TaskCategory = explicitAnchor ? 'ANCLA' : 'SECUNDARIA';
    const estado: TaskStatus = isTomorrow ? 'MANANA' : 'BANDEJA';

    return {
      titulo: cleanedTitle,
      categoria,
      carga_mental,
      duracion_estimada_min,
      primer_micro_paso: inferMicroStep(cleanedTitle, highFriction),
      estado,
      urgente: isUrgent,
      prioridad: isUrgent ? 5 : isTomorrow ? 2 : 3,
    };
  });
}

export function createTasksFromParsed(
  items: BrainDumpParsedItem[],
  nowIso: string
): Task[] {
  return items.map((item) => ({
    id: createUid('task'),
    titulo: item.titulo,
    categoria: item.categoria,
    carga_mental: item.carga_mental,
    duracion_estimada_min: item.duracion_estimada_min,
    primer_micro_paso: item.primer_micro_paso,
    estado: item.estado,
    hora_programada: null,
    prioridad: item.prioridad,
    urgente: item.urgente,
    veces_postergada: 0,
    creada_en: nowIso,
    completada_en: null,
  }));
}
