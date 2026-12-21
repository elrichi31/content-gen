import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as adBackground from "@/app/api/ads/background/route";
import * as adGenerate from "@/app/api/ads/generate/route";
import * as adImage from "@/app/api/ads/image/route";
import * as analytics from "@/app/api/analytics/route";
import * as analyticsSync from "@/app/api/analytics/sync/route";
import * as articleGenerate from "@/app/api/articles/generate/route";
import * as assets from "@/app/api/assets/route";
import * as automationItem from "@/app/api/automations/[id]/route";
import * as automationRun from "@/app/api/automations/[id]/run/route";
import * as automations from "@/app/api/automations/route";
import * as automationRuns from "@/app/api/automation-runs/route";
import * as brandItem from "@/app/api/brand-kits/[id]/route";
import * as brands from "@/app/api/brand-kits/route";
import * as campaignDuplicate from "@/app/api/campaigns/[id]/duplicate/route";
import * as campaignItem from "@/app/api/campaigns/[id]/route";
import * as campaigns from "@/app/api/campaigns/route";
import * as carouselGenerate from "@/app/api/carousels/generate/route";
import * as carouselImage from "@/app/api/carousels/image/route";
import * as carouselRemix from "@/app/api/carousels/remix/route";
import * as carouselSlides from "@/app/api/carousels/slides/route";
import * as blogExport from "@/app/api/content-items/[id]/blog-export/route";
import * as contentDuplicate from "@/app/api/content-items/[id]/duplicate/route";
import * as contentItem from "@/app/api/content-items/[id]/route";
import * as contentItems from "@/app/api/content-items/route";
import * as costs from "@/app/api/costs/route";
import * as radar from "@/app/api/radar/route";
import * as radarAutomationItem from "@/app/api/radar/automations/[id]/route";
import * as radarAutomationRun from "@/app/api/radar/automations/[id]/run/route";
import * as radarAutomations from "@/app/api/radar/automations/route";
import * as radarRun from "@/app/api/radar/run/route";
import * as radarCancel from "@/app/api/radar/runs/[id]/cancel/route";
import * as radarRestructure from "@/app/api/radar/runs/[id]/restructure/route";
import * as radarTopic from "@/app/api/radar/topics/[id]/route";
import * as watchlistItem from "@/app/api/radar/watchlist/[id]/route";
import * as watchlist from "@/app/api/radar/watchlist/route";
import * as renderJobItem from "@/app/api/render-jobs/[id]/route";
import * as renderJobs from "@/app/api/render-jobs/route";
import * as schedule from "@/app/api/schedule/route";
import * as postItem from "@/app/api/schedule/posts/[id]/route";
import * as posts from "@/app/api/schedule/posts/route";
import * as ruleItem from "@/app/api/schedule/rules/[id]/route";
import * as rules from "@/app/api/schedule/rules/route";
import * as videoCaption from "@/app/api/videos/[id]/caption/route";
import * as canvasPlan from "@/app/api/videos/[id]/canvas-plan/route";
import * as sceneAudio from "@/app/api/videos/[id]/scenes/[sceneId]/audio/route";
import * as sceneImage from "@/app/api/videos/[id]/scenes/[sceneId]/image/route";
import * as voiceoverScript from "@/app/api/videos/[id]/voiceover-script/route";
import * as videoGenerate from "@/app/api/videos/generate/route";
import * as voices from "@/app/api/voices/route";
import { readAsset, storeAsset } from "@/lib/asset-storage";
import { assertAssetSignature, assetExtensions } from "@/lib/asset-file";
import { campaignCaptions } from "@/lib/campaign-export";
import { imagesToDocument } from "@/lib/carousel-automation-rules";
import { drawAiCarousel, prepareAiCarousel } from "@/lib/carousel-pipeline";
import { carouselAssetUrlPattern, renderCarouselExport } from "@/lib/carousel-browser-export";
import { alignFrame, changeGroupFrames, DEFAULT_IMAGE_FRAME, elementFrame, hasSlideText, withElementFrame, withTextOverride } from "@/lib/carousel-elements";
import { LAYOUT_FIELDS, LAYOUT_VARIANTS, pickVariant, repairSlide } from "@/lib/carousel-generation";
import { bgStyles, fontThemes, type BgStyleId } from "@/lib/themes";
import { SLIDE_ICONS } from "@/components/slides/icons";
import { contentTitle } from "@/lib/content-title";
import { downloadPublicFile } from "@/lib/carousel-remix";
import { normalizeExplainerScript } from "@/lib/explainer";
import { enqueueGeneration, getGenerationRequest, listGenerationRequests } from "@/lib/generation-queue";
import { videoGenerationInputSchema } from "@/lib/video-generation";
import { runVideoPipeline, type VideoPipelineDependencies } from "./video-pipeline";
import { CANVAS_TEMPLATE_CATALOG, CANVAS_TEMPLATES } from "@content-gen/domain/canvas";
import { carouselZod as z3, carouselAddedImageSchema, carouselDocumentSchema, carouselElementFrameSchema, carouselSlideSchema, carouselTextKeySchema, carouselTextKeys, carouselTextOverrideSchema } from "@content-gen/domain/carousel";
import { videoDocumentSchema, WORDS_PER_SECOND } from "@content-gen/domain/video";

/*
 * Servidor MCP del Studio. Cada herramienta llama en proceso a la misma ruta de API que usa la
 * pantalla, así que hereda su validación, sus reglas de negocio y el registro de costos sin
 * duplicarlos. Lo que crea queda en borrador en la biblioteca. No se borra ni archiva contenido ni se
 * publica: eso se hace desde la app, con una persona delante. Solo se quitan cosas de agenda
 * (publicaciones del calendario, búsquedas programadas del radar), marcadas como destructivas.
 */

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Response | Promise<Response>;
type Call = { method?: string; params?: Record<string, string>; query?: Record<string, unknown>; body?: unknown };

class ToolError extends Error {}

/** Resultado que además trae una imagen: el agente la ve sin tener que iniciar sesión en el Studio. */
class WithImage {
  result: unknown; bytes: Buffer; mimeType: string;
  constructor(result: unknown, bytes: Buffer, mimeType: string) { this.result = result; this.bytes = bytes; this.mimeType = mimeType; }
}

/** Mensaje legible de un error de ruta: a veces es texto, a veces el `flatten()` de zod. */
function describe(error: unknown) {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const flat = error as { formErrors?: string[]; fieldErrors?: Record<string, string[]> };
    const fields = Object.entries(flat.fieldErrors ?? {}).map(([field, messages]) => `${field}: ${messages.join(", ")}`);
    const all = [...(flat.formErrors ?? []), ...fields];
    if (all.length) return all.join("; ");
  }
  return JSON.stringify(error);
}

/** Lee una respuesta en streaming (NDJSON o SSE) y devuelve el evento final. */
async function lastEvent(response: Response) {
  const events = (await response.text()).split("\n").map((line) => line.replace(/^data:\s*/, "").trim()).filter(Boolean)
    .map((line) => { try { return JSON.parse(line) as { type?: string; error?: string }; } catch { return null; } })
    .filter((event): event is { type?: string; error?: string } => Boolean(event));
  const final = events.reverse().find((event) => event.type === "done" || event.type === "error");
  if (!final) throw new ToolError("La operación terminó sin resultado.");
  if (final.type === "error") throw new ToolError(final.error ?? "La operación falló.");
  return final;
}

/** `scopes` decide qué herramientas existen: con solo `studio:read` no aparece ninguna que escriba o gaste. */
const ALL_SCOPES = ["studio:read", "studio:write"];

export function createStudioMcpServer({ origin, scopes = ALL_SCOPES }: { origin: string; scopes?: readonly string[] }) {
  return buildStudio({ origin, scopes, queued: true }).server;
}

/**
 * Ejecuta una herramienta que gasta, ya aprobada en la cola, con los argumentos que validó el MCP.
 * `log` recibe los pasos para que la cola muestre qué se está generando.
 */
export async function runQueuedTool({ origin, tool, args, log }: { origin: string; tool: string; args: Record<string, unknown>; log: (message: string) => void }) {
  const { server, runners } = buildStudio({ origin, scopes: ALL_SCOPES, queued: false });
  try {
    const run = runners.get(tool);
    if (!run) throw new ToolError(`La herramienta ${tool} ya no existe.`);
    const output = await run(args as never, log);
    return output instanceof WithImage ? output.result : output;
  } finally { await server.close(); }
}

type Runner = (args: never, log: (message: string) => void) => Promise<unknown>;

/**
 * Con `queued`, las herramientas que gastan no corren: se encolan y esperan a que una persona las
 * apruebe en /queue (un agente que reintenta por timeout lanzaba varios videos a la vez).
 */
function buildStudio({ origin, scopes, queued }: { origin: string; scopes: readonly string[]; queued: boolean }) {
  const server = new McpServer({ name: "content-gen-studio", version: "1.0.0" });
  const runners = new Map<string, Runner>();

  // `handler` es cualquier export de ruta: cada una declara sus params con su propio tipo.
  async function call(route: unknown, { method = "GET", params = {}, query = {}, body }: Call = {}) {
    // El origen real importa: el render usa el de la petición para que el worker descargue los assets.
    const url = new URL("/api/mcp", origin);
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    const request = new Request(url, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const response = await (route as Handler)(request, { params: Promise.resolve(params) });
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("ndjson") || type.includes("event-stream")) return lastEvent(response);
    if (response.status === 204) return { ok: true };
    if (!type.includes("json")) throw new ToolError("Esa operación devuelve un archivo; descárgalo desde la app.");
    const payload = await response.json() as { error?: unknown };
    if (!response.ok) throw new ToolError(describe(payload?.error ?? `Error ${response.status}`));
    return payload;
  }

  const saveContent = (campaignId: string, type: "carousel" | "ad" | "video" | "article", data: unknown) =>
    call(contentItems.POST, { method: "POST", body: { campaignId, type, document: { schemaVersion: 1, data } } }) as Promise<{ id: string; revision: number }>;
  const getContent = (id: string) => call(contentItem.GET, { params: { id } }) as Promise<{ id: string; revision: number; campaignId: string; type: string; archivedAt?: string | null; document: { data: Record<string, unknown> } }>;

  type Shape = Record<string, z.ZodType>;
  // `check`: validación que no gasta y corre antes de encolar, para que el agente corrija al momento.
  function tool<S extends Shape>(name: string, options: { description: string; input: S; readOnly?: boolean; spends?: boolean; destructive?: boolean; check?: (args: z.infer<z.ZodObject<S>>) => unknown }, run: (args: z.infer<z.ZodObject<S>>, log: (message: string) => void) => Promise<unknown>) {
    if (!scopes.includes(options.readOnly ? "studio:read" : "studio:write")) return;
    runners.set(name, run as Runner);
    server.registerTool(name, {
      description: options.spends && queued ? options.description + queueNote : options.description,
      inputSchema: options.input,
      annotations: { readOnlyHint: Boolean(options.readOnly), destructiveHint: Boolean(options.destructive), openWorldHint: Boolean(options.spends) },
    }, (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        await options.check?.(args);
        const output = options.spends && queued ? await enqueue(name, args) : await run(args, () => {});
        if (!(output instanceof WithImage)) return { content: [{ type: "text" as const, text: JSON.stringify(output, null, 2) }] };
        return { content: [{ type: "text" as const, text: JSON.stringify(output.result, null, 2) }, { type: "image" as const, data: output.bytes.toString("base64"), mimeType: output.mimeType }] };
      }
      catch (error) { return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : "La herramienta falló." }] }; }
    }) as never);
  }

  // El SDK admite esquemas Zod 3 del dominio y Zod 4 del servidor.
  const tool3 = tool as unknown as <S extends z3.ZodRawShape>(name: string, options: { description: string; input: S }, run: (args: { [K in keyof S]: z3.output<S[K]> }, log: (message: string) => void) => Promise<unknown>) => void;

  const id = (what: string) => z.string().min(1).describe(`ID de ${what}`);
  const campaignId = id("la campaña (ver listar_campanas)");
  const brandKitId = z.string().min(1).optional().describe("ID de marca; si se omite, la de la campaña");
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Fecha YYYY-MM-DD");
  const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("Mes YYYY-MM");
  const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("Hora HH:MM, 24 h");
  const platform = z.enum(["instagram", "tiktok", "youtube", "linkedin", "blog"]);
  const spendNote = " Gasta créditos de IA.";
  const queueNote = " No corre al momento: queda en la cola hasta que una persona la apruebe en el Studio (/queue). Devuelve solicitudId; consulta su estado y resultado con ver_solicitud y no la repitas mientras esté pendiente o en curso.";
  const enqueue = async (name: string, args: Record<string, unknown>) => {
    const { request, duplicate } = await enqueueGeneration({ tool: name, args, origin });
    return {
      solicitudId: request.id, estado: request.status, duplicada: duplicate,
      mensaje: duplicate ? "Ya había una solicitud igual sin terminar; no se encoló otra." : "Encolada. Una persona debe aprobarla en /queue; consulta su avance con ver_solicitud.",
      revisar: new URL("/queue", origin).href,
    };
  };

  type RadarAutomationRow = { id: string; name: string; active: boolean; frequency: string; time: string; weekday: number; monthDay: number; nextRunAt: string; scan: Record<string, unknown>; lastExecution?: unknown };
  const radarAutomationSummary = ({ id: automation, name, active, frequency, time, weekday, monthDay, nextRunAt, scan, lastExecution }: RadarAutomationRow) =>
    ({ id: automation, name, active, frequency, time, weekday, monthDay, nextRunAt, scan, lastExecution: lastExecution ?? null });

  /* ----------------------------------- Resumen ----------------------------------- */

  tool("resumen_estado", {
    description: "Foto del Studio en una llamada: borradores por tipo, publicaciones de los próximos 7 días (y huecos sin pieza), renders en curso o fallidos, gasto del mes, temas nuevos del radar y automatizaciones. Úsala primero para saber por dónde empezar.",
    input: {},
    readOnly: true,
  }, async () => {
    const today = new Date().toISOString().slice(0, 10);
    const week = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const [items, upcoming, jobs, radarState, automationList, radarAutomationList] = await Promise.all([
      call(contentItems.GET) as Promise<{ id: string; type: string; updatedAt: string; document: { data?: Record<string, unknown> } }[]>,
      call(posts.GET, { query: { startDate: today, endDate: week } }) as Promise<{ id: string; date: string; time: string; platform: string; status: string; contentItemId: string | null; title: string }[]>,
      call(renderJobs.GET) as Promise<{ id: string; contentItemId: string; status: string; progress: number; error: string | null; createdAt: string }[]>,
      call(radar.GET, { query: { status: "nuevo", limit: 5 } }) as Promise<{ topics: { id: string; title: string; score: number; vertical: string }[]; counts: Record<string, number>; spend: unknown }>,
      call(automations.GET) as Promise<{ id: string; name: string; active: boolean; nextSlot: unknown; lastRunAt: string | null; lastResult: string | null; lastFailed: boolean }[]>,
      call(radarAutomations.GET) as Promise<RadarAutomationRow[]>,
    ]);
    const byType = items.reduce<Record<string, number>>((counts, item) => ({ ...counts, [item.type]: (counts[item.type] ?? 0) + 1 }), {});
    return {
      biblioteca: { total: items.length, porTipo: byType, recientes: items.slice(0, 5).map((item) => ({ id: item.id, type: item.type, title: contentTitle(item as never), updatedAt: item.updatedAt })) },
      proximos7Dias: { publicaciones: upcoming.map(({ id: post, date, time, platform, status, contentItemId, title }) => ({ id: post, date, time, platform, status, contentItemId, title })), sinPieza: upcoming.filter((post) => !post.contentItemId).length },
      renders: jobs.filter((job) => ["queued", "processing", "failed"].includes(job.status)).slice(0, 10).map(({ id: job, contentItemId, status, progress, error, createdAt }) => ({ id: job, contentItemId, status, progress, error, createdAt })),
      gastoDelMes: radarState.spend,
      radar: { contadores: radarState.counts, mejoresNuevos: radarState.topics.map(({ id: topic, title, score, vertical }) => ({ id: topic, title, score, vertical })) },
      automatizaciones: automationList.map(({ id: automation, name, active, nextSlot, lastRunAt, lastResult, lastFailed }) => ({ id: automation, name, active, nextSlot, lastRunAt, lastResult, lastFailed })),
      automatizacionesRadar: radarAutomationList.map(radarAutomationSummary),
    };
  });

  /* ------------------------------ Marcas y campañas ------------------------------ */

  tool("listar_marcas", { description: "Lista las marcas (brand kits) con su color y perfil de negocio.", input: {}, readOnly: true }, () => call(brands.GET));
  const business = z.object({ sector: z.string().optional(), offering: z.string().optional(), audience: z.string().optional(), voice: z.string().optional() }).partial().describe("Perfil: sector, qué vende, audiencia y voz");
  tool("crear_marca", { description: "Crea una marca.", input: { name: z.string().min(1).max(120), primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).describe("#RRGGBB"), business: business.optional() } },
    (args) => call(brands.POST, { method: "POST", body: args }));
  tool("editar_marca", { description: "Cambia nombre, color o perfil de una marca.", input: { id: id("la marca"), name: z.string().min(1).max(120).optional(), primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), business: business.optional() } },
    ({ id: brandId, ...patch }) => call(brandItem.PATCH, { method: "PATCH", params: { id: brandId }, body: patch }));

  tool("listar_campanas", { description: "Lista las campañas activas con su brief y marca.", input: {}, readOnly: true }, () => call(campaigns.GET));
  tool("obtener_campana", { description: "Detalle de una campaña.", input: { id: campaignId }, readOnly: true }, ({ id: campaign }) => call(campaignItem.GET, { params: { id: campaign } }));
  const brief = z.object({ topic: z.string().min(3).max(240), audience: z.string().min(2).max(160), tone: z.string().min(2).max(120), language: z.string().min(2).max(40).default("es"), context: z.string().max(10000).default("") }).describe("Brief que guía la generación");
  tool("crear_campana", { description: "Crea una campaña.", input: { name: z.string().min(1).max(160), brief: brief.optional(), brandKitId: z.string().min(1).nullable().optional() } },
    (args) => call(campaigns.POST, { method: "POST", body: args }));
  tool("editar_campana", { description: "Cambia nombre, brief o marca de una campaña.", input: { id: campaignId, name: z.string().min(1).max(160).optional(), brief: brief.optional(), brandKitId: z.string().min(1).nullable().optional() } },
    ({ id: campaign, ...patch }) => call(campaignItem.PATCH, { method: "PATCH", params: { id: campaign }, body: patch }));
  tool("duplicar_campana", { description: "Duplica una campaña (sin su contenido).", input: { id: campaignId, name: z.string().optional(), keepBrand: z.boolean().default(true) } },
    ({ id: campaign, ...options }) => call(campaignDuplicate.POST, { method: "POST", params: { id: campaign }, body: options }));

  /* --------------------------------- Biblioteca --------------------------------- */

  tool("listar_contenido", {
    description: "Lista piezas de la biblioteca (carruseles, anuncios, videos, artículos) con ID, título, campaña y revisión. Para el documento completo usa obtener_contenido.",
    input: { type: z.enum(["carousel", "ad", "video", "article"]).optional(), campaignId: z.string().optional(), q: z.string().max(200).optional().describe("Texto a buscar"), status: z.enum(["active", "archived", "all"]).default("active") },
    readOnly: true,
  }, async (query) => {
    const items = await call(contentItems.GET, { query }) as { id: string; type: string; revision: number; campaignId: string; campaignName: string; updatedAt: string; archivedAt: string | null; document: { data?: { title?: unknown; headline?: unknown; topic?: unknown } } }[];
    return items.map((item) => ({ id: item.id, type: item.type, title: contentTitle(item), campaignId: item.campaignId, campaignName: item.campaignName, revision: item.revision, updatedAt: item.updatedAt, archived: Boolean(item.archivedAt) }));
  });
  tool("obtener_contenido", { description: "Documento completo de una pieza, con su revisión (necesaria para editarla).", input: { id: id("la pieza") }, readOnly: true }, ({ id: item }) => getContent(item));
  tool("editar_contenido", {
    description: "Reemplaza el documento de una pieza (por ejemplo, para corregir textos de un carrusel). Lee antes la pieza con obtener_contenido, modifica `document` y envía la misma `revision`; si alguien la cambió entretanto, falla y hay que volver a leer.",
    input: { id: id("la pieza"), revision: z.number().int().nonnegative(), document: z.record(z.string(), z.unknown()).describe("El `document.data` completo, ya modificado"), campaignId: z.string().optional().describe("Para moverla a otra campaña") },
  }, ({ id: item, revision, document, campaignId: target }) => call(contentItem.PATCH, { method: "PATCH", params: { id: item }, body: { revision, ...(target ? { campaignId: target } : {}), document: { schemaVersion: 1, data: document } } }));
  tool("duplicar_contenido", { description: "Duplica una pieza dentro de su campaña.", input: { id: id("la pieza") } }, ({ id: item }) => call(contentDuplicate.POST, { method: "POST", params: { id: item } }));
  tool("listar_assets", { description: "Imágenes, audios y videos de una campaña (los 100 más recientes). Su URL es /api/assets/{id}.", input: { campaignId, kind: z.enum(["all", "image", "audio", "video"]).default("all") }, readOnly: true },
    (query) => call(assets.GET, { query }));

  tool("ver_asset", {
    description: "Muestra una imagen guardada (slide de carrusel IA, imagen de escena, fondo de anuncio…) para revisarla. Para audio y video devuelve solo sus datos.",
    input: { id: id("el asset (ver listar_assets u obtener_contenido)") },
    readOnly: true,
  }, async ({ id: assetId }) => {
    const asset = await readAsset(assetId);
    if (!asset) throw new ToolError("Ese asset no existe.");
    const result = { id: assetId, mimeType: asset.mimeType, sizeBytes: asset.bytes.length, url: new URL(`/api/assets/${assetId}`, origin).href };
    // Más de ~4 MB en base64 revienta el contexto de muchos clientes; para revisar basta con menos.
    return asset.mimeType.startsWith("image/") && asset.bytes.length <= 4_000_000 ? new WithImage(result, asset.bytes, asset.mimeType) : result;
  });
  tool("subir_asset", {
    description: "Guarda en una campaña una imagen, audio o video (PNG, JPG, WebP, MP3, WAV o MP4) desde una URL pública o en base64, p. ej. un logo o una foto que te pasaron. Devuelve su ID y URL para usarla con editar_contenido.",
    input: {
      campaignId,
      url: z.string().url().max(2000).optional().describe("URL pública http(s) del archivo"),
      base64: z.string().max(14_000_000).optional().describe("Contenido en base64 (máx. ~10 MB), alternativa a url"),
      mimeType: z.enum(Object.keys(assetExtensions) as [string, ...string[]]).optional().describe("Obligatorio con base64"),
      filename: z.string().min(1).max(120).optional(),
      contentItemId: z.string().optional().describe("Pieza a la que pertenece, si aplica"),
    },
  }, async ({ campaignId: campaign, url, base64, mimeType, filename, contentItemId }) => {
    if (Boolean(url) === Boolean(base64)) throw new ToolError("Pasa url o base64, uno de los dos.");
    const file = url ? await downloadPublicFile(url) : { bytes: Buffer.from(base64 ?? "", "base64"), contentType: mimeType ?? "", filename: filename ?? "archivo" };
    const type = (mimeType ?? file.contentType).split(";")[0].trim().replace("image/jpg", "image/jpeg");
    if (!assetExtensions[type]) throw new ToolError(`Tipo no admitido (${type || "desconocido"}). Admitidos: ${Object.keys(assetExtensions).join(", ")}.`);
    // Lo mismo que exige la subida desde la app: que los bytes sean de verdad lo que dicen ser.
    try { assertAssetSignature(file.bytes, type); } catch { throw new ToolError(`El contenido no es un ${type} válido.`); }
    const asset = await storeAsset({ bytes: file.bytes, mimeType: type, filename: filename ?? file.filename, campaignId: campaign, contentItemId: contentItemId ?? null }) as { id: string };
    return { id: asset.id, mimeType: type, sizeBytes: file.bytes.length, url: `/api/assets/${asset.id}` };
  });
  tool("textos_campana", {
    description: "Lo listo para publicar de una campaña: el caption y los hashtags de cada pieza y la URL del último render terminado de cada video.",
    input: { campaignId },
    readOnly: true,
  }, async ({ campaignId: campaign }) => {
    const [items, jobs] = await Promise.all([
      call(contentItems.GET, { query: { campaignId: campaign } }) as Promise<{ id: string; type: "carousel" | "ad" | "video" | "article"; document: { data: unknown } }[]>,
      call(renderJobs.GET) as Promise<{ contentItemId: string; status: string; outputAssetId: string | null; completedAt: string | null }[]>,
    ]);
    return items.filter((item) => item.type !== "article").map((item) => {
      const render = jobs.filter((job) => job.contentItemId === item.id && job.status === "completed" && job.outputAssetId)
        .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))[0];
      // campaignCaptions antepone una etiqueta [tipo-id] pensada para el .txt del ZIP; aquí sobra.
      const text = campaignCaptions([{ id: item.id, type: item.type as "carousel" | "ad" | "video", document: item.document.data }]).split("\n").slice(1).join("\n").trim();
      return { id: item.id, type: item.type, title: contentTitle(item as never), texto: text || null, video: render ? new URL(`/api/assets/${render.outputAssetId}`, origin).href : null };
    });
  });

  /* --------------------------------- Carruseles --------------------------------- */

  /*
   * Como en video: el agente escribe los slides y elige el diseño; el Studio solo valida y guarda.
   * No llama a ninguna IA, así que ni gasta ni pasa por la cola.
   */
  // El SDK acepta Zod 3 y 4, pero cada esquema compuesto debe usar una sola versión.
  const slideText = (max: number) => z3.string().trim().max(max).optional();
  const assetUrl = carouselAddedImageSchema.shape.url.regex(carouselAssetUrlPattern, "Usa la URL /api/assets/{id} devuelta por subir_asset o generar_imagen.");
  const scriptSlide = z3.object({
    layout: carouselSlideSchema.shape.layout,
    layoutVariant: z3.string().max(40).optional().describe("Variante del layout (ver listar_layouts_carrusel); si se omite se reparte una"),
    title: slideText(200), subtitle: slideText(300), content: slideText(600),
    listItems: z3.array(z3.object({ emoji: z3.string().max(12).describe("Emoji, número («01») o cifra («73%») que abre la línea"), text: z3.string().trim().min(1).max(200) })).max(8).optional(),
    bigNumber: slideText(20), bigNumberLabel: slideText(200), quote: slideText(400), quoteAuthor: slideText(80), ctaText: slideText(200), ctaSubtext: slideText(300),
    imageUrl: z3.string().max(2000).optional().describe("Foto para split, imageOverlay o variantes con imagen: la URL que devuelve subir_asset o generar_imagen"),
    titleSize: carouselSlideSchema.shape.titleSize,
    icon: z3.enum(["", ...Object.keys(SLIDE_ICONS)]).optional().describe("Icono arriba a la derecha del slide; \"\" quita el asterisco que la portada neon trae por defecto"),
    textOverrides: carouselSlideSchema.shape.textOverrides.describe("Ajustes por texto o índice de lista. Consulta listar_layouts_carrusel."),
    addedImages: z3.array(carouselAddedImageSchema.partial({ id: true }).extend({ url: assetUrl })).optional().describe("Capas de imágenes añadidas. Si se omite el id, se asigna un UUID."),
  });
  const carouselStyle = z3.object({
    surface: z3.enum(["light", "dark", "brand", "neon"]).describe("Fondo base de todos los slides"),
    decor: z3.boolean().describe("Formas de adorno en los márgenes (no aplica en neon)"),
    font: carouselTextOverrideSchema.shape.fontFamily.unwrap(),
    background: z3.enum(Object.keys(bgStyles) as [BgStyleId, ...BgStyleId[]]).describe("Patrón sobre el fondo oscuro"),
    color: z3.string().regex(/^#[0-9a-fA-F]{6}$/).describe("#RRGGBB; si se omite, el color de la marca"),
  }).partial();
  tool("listar_layouts_carrusel", {
    description: "Guía de layouts, variantes, estilo y ajustes por elemento. Úsala antes de crear_carrusel_desde_guion o editar_elemento_carrusel.",
    input: {},
    readOnly: true,
  }, async () => ({
    layouts: Object.entries(LAYOUT_FIELDS).map(([layout, fields]) => ({ layout, fields, variants: LAYOUT_VARIANTS[layout] })),
    estilo: {
      surface: { light: "papel claro", dark: "tinta oscura", brand: "alterna oscuro con slides enteros del color de marca", neon: "negro con luces de color, titulares finos y cabecera con marca y número" },
      font: Object.keys(fontThemes), background: Object.keys(bgStyles),
    },
    iconos: Object.keys(SLIDE_ICONS),
    elementos: {
      frame: "{ x, y, width, height, rotation? } en porcentajes de la diapositiva; rotation en grados entre -360 y 360 (por defecto 0). x e y desde 0, width y height desde 2, x + width e y + height como máximo 100.",
      textOverrides: {
        claves: [...carouselTextKeys, "Índice de lista desde 0 como cadena (por ejemplo «0»)."],
        campos: "frame opcional, fontSize entre 1 y 100 cqw (1 cqw equivale al 1 % del ancho), fontFamily opcional.",
        fuentes: carouselTextOverrideSchema.shape.fontFamily.unwrap().options,
      },
      addedImages: {
        id: "UUID. Se asigna al crear o agregar si se omite.",
        url: "URL /api/assets/{id} devuelta por subir_asset o generar_imagen.",
        fuentes: carouselAddedImageSchema.shape.source.options,
        frame: "Marco de la imagen dentro de la diapositiva.",
      },
      grupos: "editar_elemento_carrusel permite mover_grupo (dx, dy en puntos porcentuales) y alinear (izquierda, centro, derecha, arriba, medio, abajo respecto a la diapositiva). Cada elemento debe tener un frame guardado; asigna uno primero con mover.",
      ejemplo: {
        textOverrides: { title: { frame: { x: 10, y: 15, width: 80, height: 25, rotation: 15 }, fontSize: 12, fontFamily: "playfair" } },
        addedImages: [{ url: "/api/assets/123e4567-e89b-42d3-a456-426614174000", source: "upload", frame: DEFAULT_IMAGE_FRAME }],
        grupo: { type: "alinear", elements: ["title", "image:123e4567-e89b-42d3-a456-426614174000"], alignment: "centro" },
      },
    },
    notas: [
      "Empieza con cover y cierra con cta; entre medias, varía layouts y variantes.",
      "Envuelve una palabra entre *asteriscos* para resaltarla.",
      "Donde los campos dicen imageQuery, aquí va imageUrl (de subir_asset o generar_imagen); sin foto, split e imageOverlay dejan un hueco.",
      "En una pieza guardada el estilo vive en document.style ({ surface, decor, font, background, customColor }) y cada slide en document.slides: se cambian con editar_contenido.",
    ],
  }));
  tool3("crear_carrusel_desde_guion", {
    description: "Guarda un carrusel editable desde tu guion con layouts, estilo, textOverrides e imágenes añadidas. Consulta listar_layouts_carrusel para ver las opciones. No llama a una IA ni pasa por la cola.",
    input: {
      campaignId: z3.string().min(1), topic: z3.string().trim().min(3).max(240).describe("Nombre de la pieza en la biblioteca"),
      slides: z3.array(scriptSlide).min(1).max(20),
      caption: z3.object({ text: z3.string().trim().max(2200), hashtags: z3.array(z3.string().trim().min(1).max(80)).max(30).default([]) }).optional(),
      platform: carouselDocumentSchema.shape.platform,
      style: carouselStyle.optional(),
    },
  }, async ({ campaignId: campaign, topic, slides, caption, platform: target, style }) => {
    const { color, ...look } = style ?? {};
    const document = carouselDocumentSchema.parse({
      schemaVersion: 1, topic, platform: target, caption: caption ?? { text: "", hashtags: [] },
      // repairSlide: un layout sin el campo que dibuja pasa a `content` en vez de salir vacío.
      slides: slides.map(({ addedImages, ...raw }, index) => {
        const slide = repairSlide(raw);
        return { ...slide, layoutVariant: slide.layoutVariant ?? pickVariant(String(slide.layout), undefined, index), id: randomUUID(), backgroundColor: "bg-card", textColor: "text-foreground", accentColor: "text-primary",
          ...(addedImages ? { addedImages: addedImages.map((image) => ({ ...image, id: image.id ?? randomUUID() })) } : {}) };
      }),
      // Misma forma que guarda el editor; lo que falte lo completa con sus valores por defecto al abrir.
      ...(style ? { style: { ...look, ...(color ? { customColor: color, themeTouched: true } : {}) } } : {}),
    });
    const saved = await saveContent(campaign, "carousel", document);
    return {
      contentItemId: saved.id, revision: saved.revision, abrir: `/carousel?id=${saved.id}`,
      slides: document.slides.map(({ layout, layoutVariant }) => ({ layout, layoutVariant })),
      missingPhotos: document.slides.filter((slide) => (slide.layout === "split" || slide.layout === "imageOverlay") && !slide.imageUrl).length,
    };
  });

  async function getCarousel(contentItemId: string) {
    const item = await getContent(contentItemId);
    if (item.type !== "carousel" || item.archivedAt) throw new ToolError("La pieza no es un carrusel activo.");
    const document = carouselDocumentSchema.safeParse(item.document.data);
    if (!document.success) throw new ToolError("El documento guardado no es un carrusel válido.");
    return { item, document: document.data };
  }

  const imageElement = z3.string().regex(/^image:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
  const element = z3.union([carouselTextKeySchema, imageElement]).describe("Campo de texto, índice de lista desde 0 o image:<UUID>.");
  tool3("editar_elemento_carrusel", {
    description: "Edita elementos del carrusel con la revisión de obtener_contenido. Mueve, redimensiona o rota; ajusta tipografía; restablece posición, fuente o todo; agrega o quita imágenes; mueve o alinea grupos. Devuelve la revisión nueva y la diapositiva.",
    input: {
      contentItemId: z3.string().min(1), revision: z3.number().int().nonnegative(), slideIndex: z3.number().int().nonnegative().describe("Índice desde 0."),
      action: z3.discriminatedUnion("type", [
        z3.object({ type: z3.literal("mover"), element, frame: carouselElementFrameSchema }),
        carouselTextOverrideSchema.omit({ frame: true }).extend({ type: z3.literal("tipografia"), element: carouselTextKeySchema }),
        z3.object({ type: z3.literal("restablecer"), element, property: z3.enum(["todo", "posicion", "fuente"]).default("todo") }),
        z3.object({ type: z3.literal("agregar_imagen"), url: assetUrl, source: carouselAddedImageSchema.shape.source.default("upload"), frame: carouselElementFrameSchema.optional() }),
        z3.object({ type: z3.literal("quitar_imagen"), id: carouselAddedImageSchema.shape.id }),
        z3.object({ type: z3.literal("mover_grupo"), elements: z3.array(element).min(2).max(20), dx: z3.number().min(-100).max(100), dy: z3.number().min(-100).max(100) }),
        z3.object({ type: z3.literal("alinear"), elements: z3.array(element).min(2).max(20), alignment: z3.enum(["izquierda", "centro", "derecha", "arriba", "medio", "abajo"]) }),
      ]),
    },
  }, async ({ contentItemId, revision, slideIndex, action }) => {
    const { item, document } = await getCarousel(contentItemId);
    if (item.revision !== revision) throw new ToolError(`El contenido cambió en otra edición. La revisión actual es ${item.revision}. Vuelve a leerlo.`);
    const slide = document.slides[slideIndex];
    if (!slide) throw new ToolError("El índice de diapositiva está fuera de rango.");
    const imageId = action.type === "quitar_imagen" ? action.id
      : "element" in action && action.element.startsWith("image:") ? action.element.slice(6) : undefined;
    if (imageId && !slide.addedImages?.some(({ id }) => id === imageId)) throw new ToolError("La imagen añadida no existe en esa diapositiva.");
    if ("element" in action && !imageId && !hasSlideText(slide, action.element) && !(action.type === "restablecer" && slide.textOverrides?.[action.element])) {
      throw new ToolError("El texto no existe en esa diapositiva para el layout elegido.");
    }

    let next = slide;
    switch (action.type) {
      case "mover":
        next = withElementFrame(slide, action.element, action.frame);
        break;
      case "tipografia": {
        const { fontSize, fontFamily } = action;
        if (fontSize === undefined && fontFamily === undefined) throw new ToolError("Indica fontSize, fontFamily o ambos.");
        next = withTextOverride(slide, action.element, { ...(fontSize !== undefined ? { fontSize } : {}), ...(fontFamily !== undefined ? { fontFamily } : {}) });
        break;
      }
      case "restablecer":
        if (imageId && action.property === "fuente") throw new ToolError("Una imagen no tiene fuente de texto.");
        next = imageId ? withElementFrame(slide, action.element, DEFAULT_IMAGE_FRAME)
          : withTextOverride(slide, action.element, action.property === "posicion" ? { frame: undefined } : action.property === "fuente" ? { fontFamily: undefined } : { frame: undefined, fontSize: undefined, fontFamily: undefined });
        break;
      case "agregar_imagen":
        next = { ...slide, addedImages: [...(slide.addedImages ?? []), { id: randomUUID(), url: action.url, source: action.source, frame: action.frame ?? DEFAULT_IMAGE_FRAME }] };
        break;
      case "quitar_imagen":
        next = { ...slide, addedImages: slide.addedImages?.filter(({ id }) => id !== action.id) };
        break;
      case "mover_grupo":
      case "alinear": {
        if (new Set(action.elements).size !== action.elements.length) throw new ToolError("Los elementos del grupo deben ser distintos.");
        const frames: Record<string, NonNullable<ReturnType<typeof elementFrame>>> = {};
        for (const element of action.elements) {
          const image = element.startsWith("image:");
          if (image ? !slide.addedImages?.some(({ id }) => id === element.slice(6)) : !hasSlideText(slide, element)) throw new ToolError(`El elemento ${element} no existe en esa diapositiva.`);
          const frame = elementFrame(slide, element);
          if (!frame) throw new ToolError(`El elemento ${element} no tiene un marco guardado; asígnalo antes con mover.`);
          frames[element] = frame;
        }
        const updated = action.type === "alinear" ? Object.fromEntries(Object.entries(frames).map(([element, frame]) => [element, alignFrame(frame, action.alignment)])) : changeGroupFrames(frames, action.dx, action.dy);
        next = Object.entries(updated).reduce((current, [element, frame]) => withElementFrame(current, element, frame), slide);
        break;
      }
    }
    const edited = carouselDocumentSchema.parse({ ...document, slides: document.slides.map((current, index) => index === slideIndex ? next : current) });
    const saved = await call(contentItem.PATCH, { method: "PATCH", params: { id: item.id }, body: { revision, document: { schemaVersion: 1, data: edited } } }) as { revision: number };
    return { contentItemId: item.id, revision: saved.revision, slideIndex, slide: edited.slides[slideIndex] };
  });

  tool("exportar_carrusel", {
    description: "Renderiza un borrador guardado con el mismo diseño del editor, incluidos tipografía y elementos añadidos. Guarda el PNG de una diapositiva o el ZIP con todas y su descripción como asset de la campaña.",
    input: {
      contentItemId: id("el carrusel guardado"), format: z.enum(["png", "zip"]),
      slideIndex: z.number().int().nonnegative().optional().describe("Solo PNG. Índice desde 0; por defecto, la portada."),
    },
  }, async ({ contentItemId, format, slideIndex }) => {
    if (format === "zip" && slideIndex !== undefined) throw new ToolError("El ZIP incluye todas las diapositivas. Omite slideIndex.");
    const { item, document } = await getCarousel(contentItemId);
    const campaign = await call(campaignItem.GET, { params: { id: item.campaignId } }) as { brandKitId?: string | null };
    const bytes = await renderCarouselExport(document, { format, slideIndex: slideIndex ?? 0, campaignId: item.campaignId, campaignBrandId: campaign.brandKitId });
    const mimeType = format === "png" ? "image/png" : "application/zip";
    const filename = format === "png" ? `slide-${String((slideIndex ?? 0) + 1).padStart(2, "0")}.png` : "carrusel.zip";
    const asset = await storeAsset({ bytes, mimeType, filename, campaignId: item.campaignId, contentItemId: item.id });
    return { id: asset.id, url: `/api/assets/${asset.id}`, mimeType, sizeBytes: bytes.length, contentItemId: item.id, revision: item.revision };
  });

  tool("crear_carrusel", {
    description: "Si puedes escribir tú los slides, usa mejor crear_carrusel_desde_guion (no gasta). Genera con la IA del Studio un carrusel editable (layouts con texto) sobre un tema y lo guarda como borrador en la biblioteca. Unos $0.02, más fotos si se piden." + spendNote,
    input: {
      campaignId, topic: z.string().min(3).max(240), slideCount: z.number().int().min(3).max(20).default(6),
      imageSource: z.enum(["none", "unsplash", "openai", "illustration"]).default("none").describe("Fotos para los layouts que las llevan"),
      context: z.string().max(10000).optional().describe("Datos y fuentes que el guion debe respetar"),
      audience: z.string().optional(), tone: z.string().optional(), brandKitId,
    },
    spends: true,
  }, async (args) => {
    const { document, missingPhotos } = await call(carouselGenerate.POST, { method: "POST", body: args }) as { document: { topic: string }; missingPhotos: number };
    const saved = await saveContent(args.campaignId, "carousel", document);
    return { contentItemId: saved.id, title: document.topic, missingPhotos, abrir: `/carousel?id=${saved.id}` };
  });
  tool("crear_carrusel_imagenes_ia", {
    description: "Genera un carrusel donde cada slide es una imagen dibujada entera por IA (texto incluido, con la marca) y lo guarda como borrador. Nano Banana ~$0.07/slide, GPT Image ~$0.17/slide. Tarda 1-2 minutos." + spendNote,
    input: { campaignId, topic: z.string().min(3).max(500), slides: z.number().int().min(2).max(10).default(6), provider: z.enum(["gemini", "openai"]).default("gemini"), brandKitId },
    spends: true,
  }, async ({ campaignId: campaign, ...input }) => {
    const prepared = await prepareAiCarousel(input, campaign);
    const drawn = await drawAiCarousel(prepared.input, prepared.brand, { campaignId: campaign });
    const saved = await saveContent(campaign, "carousel", imagesToDocument(input.topic.slice(0, 240), drawn.slides));
    const failed = drawn.slides.filter((slide) => slide.error).length;
    return { contentItemId: saved.id, slides: drawn.slides.length - failed, failedSlides: failed, abrir: `/carousel?id=${saved.id}` };
  });
  tool("remix_carrusel", {
    description: "Toma un artículo o página web (URL) y lo convierte en un carrusel editable guardado como borrador." + spendNote,
    input: { campaignId, url: z.string().url(), slideCount: z.number().int().min(3).max(20).default(6), audience: z.string().optional(), tone: z.string().optional() },
    spends: true,
  }, async ({ campaignId: campaign, ...input }) => {
    const { document } = await call(carouselRemix.POST, { method: "POST", body: input }) as { document: { topic: string } };
    const saved = await saveContent(campaign, "carousel", document);
    return { contentItemId: saved.id, title: document.topic, abrir: `/carousel?id=${saved.id}` };
  });
  tool("modificar_slides_carrusel", {
    description: "Regenera una slide de un carrusel guardado (action=regenerate, con su índice desde 0) o añade una slide de contenido antes del CTA (action=add), y guarda el cambio." + spendNote,
    input: { contentItemId: id("el carrusel"), action: z.enum(["regenerate", "add"]), index: z.number().int().nonnegative().optional(), brandKitId },
    spends: true,
  }, async ({ contentItemId, ...input }) => {
    const current = await getContent(contentItemId);
    if (current.type !== "carousel") throw new ToolError("Esa pieza no es un carrusel.");
    const { document } = await call(carouselSlides.POST, { method: "POST", body: { ...input, document: current.document.data } }) as { document: unknown };
    const saved = await call(contentItem.PATCH, { method: "PATCH", params: { id: contentItemId }, body: { revision: current.revision, document: { schemaVersion: 1, data: { ...current.document.data, ...(document as object) } } } }) as { revision: number };
    return { contentItemId, revision: saved.revision };
  });
  tool("generar_imagen", {
    description: "Genera o busca una imagen (OpenAI, Unsplash o ilustración en el color dado) y la guarda como asset. Devuelve su URL para usarla en un slide con editar_contenido." + spendNote,
    input: { source: z.enum(["openai", "unsplash", "illustration"]), prompt: z.string().min(3).max(500), campaignId: z.string().optional(), color: z.string().max(60).optional() },
    spends: true,
  }, (args) => call(carouselImage.POST, { method: "POST", body: args }));

  /* --------------------------------- Anuncios --------------------------------- */

  tool("crear_anuncio", {
    description: "Genera un anuncio estático (titular, texto, CTA) y lo guarda como borrador." + spendNote,
    input: {
      campaignId, topic: z.string().min(3).max(240), format: z.enum(["story", "square", "landscape"]).default("square"),
      layout: z.enum(["comparison", "promo", "feature", "testimonial", "painSolution"]).default("promo"),
      audience: z.string().optional(), tone: z.string().optional(), context: z.string().max(10000).optional(), brandKitId,
    },
    spends: true,
  }, async (args) => {
    const { document } = await call(adGenerate.POST, { method: "POST", body: args }) as { document: { headline?: string } };
    const saved = await saveContent(args.campaignId, "ad", document);
    return { contentItemId: saved.id, headline: document.headline, abrir: `/ads?id=${saved.id}` };
  });
  tool("generar_imagen_anuncio", {
    description: "Dibuja con IA la imagen de un anuncio guardado (image) o solo su fondo (background, con descripción opcional) y guarda el cambio." + spendNote,
    input: { contentItemId: id("el anuncio"), mode: z.enum(["image", "background"]).default("image"), provider: z.enum(["openai", "gemini"]).default("gemini").describe("Solo para background"), description: z.string().max(500).optional(), brandKitId },
    spends: true,
  }, async ({ contentItemId, mode, ...input }) => {
    const current = await getContent(contentItemId);
    if (current.type !== "ad") throw new ToolError("Esa pieza no es un anuncio.");
    const body = { ...input, document: current.document.data, campaignId: current.campaignId };
    const result = await call(mode === "background" ? adBackground.POST : adImage.POST, { method: "POST", body }) as { document?: unknown };
    if (!result.document) return result;
    const saved = await call(contentItem.PATCH, { method: "PATCH", params: { id: contentItemId }, body: { revision: current.revision, document: { schemaVersion: 1, data: result.document } } }) as { revision: number };
    return { contentItemId, revision: saved.revision };
  });

  /* --------------------------------- Artículos --------------------------------- */

  tool("crear_articulo", {
    description: "Redacta un artículo de blog (opcionalmente investigando en la web con fuentes citadas) y lo guarda como borrador. Puede tardar un par de minutos con búsqueda web." + spendNote,
    input: { campaignId, prompt: z.string().min(10).max(4000).describe("El encargo del artículo"), words: z.number().int().min(300).max(3000).default(1200), webSearch: z.boolean().default(true), category: z.string().max(80).optional(), audience: z.string().optional(), tone: z.string().optional() },
    spends: true,
  }, async ({ campaignId: campaign, ...input }) => {
    const { article, sources } = await call(articleGenerate.POST, { method: "POST", body: input }) as { article: { title: string; slug: string }; sources?: unknown[] };
    const saved = await saveContent(campaign, "article", article);
    return { contentItemId: saved.id, title: article.title, slug: article.slug, sources: sources?.length ?? 0, abrir: "/articles" };
  });
  tool("exportar_articulo_blog", {
    description: "Escribe el artículo (.md y portada) en el repositorio local del sitio. No hace commit ni publica: el commit lo hace una persona.",
    input: { contentItemId: id("el artículo"), overwrite: z.boolean().default(false) },
  }, ({ contentItemId, overwrite }) => call(blogExport.POST, { method: "POST", params: { id: contentItemId }, body: { overwrite } }));

  /* ----------------------------------- Video ----------------------------------- */

  tool("crear_video", {
    description: "Escribe el guion de un video por escenas y lo guarda como borrador. Plantillas: standard, timeline o explainer (educativo); todas se animan y renderizan con el motor Canvas. Luego: imágenes, voz, generar_plan_canvas y render." + spendNote,
    input: { campaignId, topic: z.string().min(3).max(240), templateId: z.enum(["standard", "timeline", "explainer"]).default("standard"), targetDurationSeconds: z.number().int().min(15).max(180).default(45), context: z.string().max(12000).optional().describe("Lo que ya sabes del tema (datos, cifras, fechas, fuentes): el guion lo usa como fuente de verdad"), webSearch: z.boolean().default(false).describe("Búsqueda web propia del Studio antes del guion (cuesta más). Déjala en false si ya investigaste: pasa lo que encontraste en context"), audience: z.string().optional(), tone: z.string().optional() },
    spends: true,
  }, async (args) => {
    const { document } = await call(videoGenerate.POST, { method: "POST", body: args }) as { document: { title?: string; scenes: { id: string }[] } };
    const saved = await saveContent(args.campaignId, "video", document);
    return { contentItemId: saved.id, title: document.title, scenes: document.scenes.map((scene) => scene.id), abrir: args.templateId === "explainer" ? `/explainer?id=${saved.id}` : `/video?id=${saved.id}` };
  });
  /** Pasos del pipeline de video sobre las mismas rutas que la pantalla; `caption` dado se guarda tal cual. */
  const videoDeps = (log: (message: string) => void, create: () => Promise<string>, caption?: { text: string; hashtags: string[] }): VideoPipelineDependencies => ({
    progress: (step) => log(`Paso: ${step}`),
    create,
    read: async (item) => {
      const current = await getContent(item);
      return { type: current.type, revision: current.revision, document: videoDocumentSchema.parse(current.document.data) };
    },
    image: (item, sceneId, prompt, source, revision) => call(sceneImage.POST, { method: "POST", params: { id: item, sceneId }, body: { prompt, source, revision } }),
    voiceover: (item, revision) => call(voiceoverScript.POST, { method: "POST", params: { id: item }, body: { action: "generate", revision } }),
    audio: (item, sceneId, voiceId, modelId, revision) => call(sceneAudio.POST, { method: "POST", params: { id: item, sceneId }, body: { voiceId, modelId, revision } }),
    caption: (item, revision) => call(videoCaption.POST, { method: "POST", params: { id: item }, body: caption ? { action: "edit", revision, caption } : { action: "generate", revision } }),
    canvasPlan: (item, onlyMissing) => call(canvasPlan.POST, { method: "POST", params: { id: item }, body: onlyMissing ? { onlyMissing } : {} }),
    render: async (item) => {
      const job = await call(renderJobs.POST, { method: "POST", body: { contentItemId: item } }) as { id: string; status: string };
      const jobs = await call(renderJobs.GET, { query: { contentItemId: item } }) as { id: string; status: string }[];
      const saved = jobs.find((candidate) => candidate.id === job.id);
      if (!saved) throw new ToolError(`No se pudo verificar el render ${job.id}. Consulta listar_renders antes de reintentarlo.`);
      return saved;
    },
  });

  tool("generar_video_completo", {
    description: "Si puedes escribir tú el guion, usa mejor crear_video_desde_guion (tú eliges narración y animaciones; sale mejor y más barato). Esta genera un video de principio a fin con la IA del Studio: guion, imágenes, narración si se pasa voiceId, plan de animaciones, caption y render automático con el motor Canvas: las imágenes (imageSource) van de fondo y la IA anima cada escena; la respuesta trae `animations` con las plantillas de cada escena. Guarda un borrador y devuelve contentItemId y renderJob; el MP4 aún no está listo: consultar listar_renders hasta completed y abrir el outputAssetId con ver_asset. Si falla, devuelve el borrador y failedStep para continuar con las herramientas por escena, sin volver a crear ni gastar todo. Puede tardar varios minutos. No publica." + spendNote,
    input: {
      campaignId, topic: z.string().trim().min(3).max(240),
      templateId: z.enum(["standard", "timeline", "explainer"]).default("explainer").describe("explainer (por defecto): el guion se escribe a partir de las animaciones del motor Canvas, que salen ya elegidas. standard/timeline: guion con su estructura propia y las animaciones se eligen después"),
      targetDurationSeconds: z.number().int().min(15).max(180).default(45),
      context: z.string().max(12000).optional().describe("Lo que ya sabes del tema (datos, cifras, fechas, fuentes): el guion lo usa como fuente de verdad"),
      webSearch: z.boolean().default(false).describe("Búsqueda web propia del Studio antes del guion (cuesta más). Déjala en false si ya investigaste: pasa lo que encontraste en context"),
      audience: z.string().max(160).optional(), tone: z.string().max(120).optional(),
      language: z.string().min(2).max(40).optional(),
      imageSource: z.enum(["none", "unsplash", "openai"]).default("unsplash").describe("Fotos de fondo de las escenas, bajo las animaciones"),
      voiceId: z.string().min(8).max(64).optional().describe("Voz de listar_voces; si se omite, video sin narración"),
      modelId: z.string().min(3).max(80).default("eleven_multilingual_v2"),
    },
    spends: true,
  }, async ({ imageSource, voiceId, modelId, ...args }, log) => {
    const result = await runVideoPipeline({ topic: args.topic, imageSource, voiceId, modelId }, videoDeps(log, async () => {
      const generated = await call(videoGenerate.POST, { method: "POST", body: args }) as { document: unknown };
      const document = videoDocumentSchema.parse(generated.document);
      return (await saveContent(args.campaignId, "video", document)).id;
    }));
    return { ...result, abrir: args.templateId === "explainer" ? `/explainer?id=${result.contentItemId}` : `/video?id=${result.contentItemId}`, narracion: Boolean(voiceId) };
  });
  /*
   * El agente escribe el guion y elige las animaciones; el Studio solo lo valida y lo produce (fotos,
   * voz, caption, render). La IA del Studio escribía peor que el agente, que además ya trae el contexto,
   * y así se ahorran las llamadas de guion y plan.
   */
  const scriptScene = z.object({
    title: z.string().trim().min(1).max(120).describe("Título en pantalla, 2 a 6 palabras"),
    voiceover: z.string().trim().min(1).max(1200).describe("Lo que dice la voz: frases completas y habladas, cifras escritas como se pronuncian, sin siglas raras ni MAYÚSCULAS. Contiene literalmente cada cue y cada from de sus animaciones"),
    beats: z.array(z.record(z.string(), z.unknown())).min(1).max(3).describe("1 a 3 planes de listar_animaciones (campo `example.plan`), en el orden de la voz; desde el segundo, con \"from\": la frase literal donde empieza. Una por cada ~7 s de voz (unas 17 palabras)"),
    photo: z.string().trim().max(120).optional().describe("2 a 4 palabras en inglés para buscar la foto de fondo"),
  });
  const scriptInput = {
    campaignId, title: z.string().trim().min(3).max(180).describe("Título del video"),
    scenes: z.array(scriptScene).min(3).max(12).describe("Escenas en orden: gancho (hook) → desarrollo → cierre (outro en la última)"),
    language: z.string().min(2).max(40).default("es"),
    caption: z.object({ text: z.string().trim().min(1).max(2200), hashtags: z.array(z.string().trim().min(1).max(80)).max(30).default([]) }).optional().describe("Caption y hashtags; si se omite, los escribe la IA del Studio"),
    imageSource: z.enum(["none", "unsplash", "openai"]).default("unsplash").describe("Fotos de fondo de cada escena (usa `photo`)"),
    voiceId: z.string().min(8).max(64).optional().describe("Voz de listar_voces; si se omite, video sin narración"),
    modelId: z.string().min(3).max(80).default("eleven_multilingual_v2"),
  };
  type ScriptArgs = z.infer<z.ZodObject<typeof scriptInput>>;
  /** Guion → documento del educativo con su plan Canvas; `rejected` dice qué animaciones no pasaron y por qué. */
  const scriptDocument = (args: ScriptArgs, primaryColor?: string) => {
    const words = args.scenes.reduce((sum, scene) => sum + scene.voiceover.split(/\s+/).filter(Boolean).length, 0);
    const input = videoGenerationInputSchema.parse({ topic: args.title.slice(0, 240), language: args.language, targetDurationSeconds: Math.min(180, Math.max(15, Math.round(words / WORDS_PER_SECOND))) });
    const rejected: string[] = [];
    const document = normalizeExplainerScript({ displayTitle: args.title, scenes: args.scenes.map((scene) => ({ ...scene, visual: scene.title })) }, { ...input, primaryColor }, rejected);
    return { document, rejected };
  };
  tool("crear_video_desde_guion", {
    description: "Produce un video con el guion y las animaciones que escribes TÚ (motor Canvas): el Studio no reescribe nada, solo pone fotos de fondo, la voz si pasas voiceId, el caption y encola el render. Antes mira listar_animaciones: cada animación dice cuándo usarla (useFor) y cuándo no (avoid). Reglas que se comprueban al llamar, sin gastar: cada elemento de una animación (paso, punto, fecha, nodo, lugar, cifra) lleva un \"cue\" de 1 a 3 palabras copiadas literalmente de la narración de su escena, y caben tantas animaciones como ~7 s de voz. Si algo no pasa, devuelve qué corregir por escena y no encola nada. Devuelve contentItemId y renderJob vía ver_solicitud. No publica." + spendNote,
    input: scriptInput,
    spends: true,
    check: (args) => {
      const { document, rejected } = scriptDocument(args);
      const missing = document.scenes.flatMap((scene, index) => (scene.content.canvas ? [] : [`Escena ${index + 1} (${scene.id}): se quedó sin ninguna animación válida.`]));
      const problems = [...rejected, ...missing];
      if (problems.length) throw new ToolError(`El guion no pasó la revisión; corrige y vuelve a llamar (no se encoló ni se gastó nada):\n- ${problems.join("\n- ")}`);
    },
  }, async ({ imageSource, voiceId, modelId, caption, ...rest }, log) => {
    const args = { imageSource, voiceId, modelId, caption, ...rest };
    const result = await runVideoPipeline({ topic: args.title, imageSource, voiceId, modelId }, videoDeps(log, async () => {
      // El color de la marca de la campaña, como en el guion que escribe el Studio.
      const campaign = await call(campaignItem.GET, { params: { id: args.campaignId } }) as { brandKitId?: string | null };
      const brand = campaign.brandKitId ? (await call(brands.GET) as { id: string; primaryColor?: string }[]).find((item) => item.id === campaign.brandKitId) : undefined;
      return (await saveContent(args.campaignId, "video", scriptDocument(args, brand?.primaryColor).document)).id;
    }, caption));
    return { ...result, abrir: `/explainer?id=${result.contentItemId}`, narracion: Boolean(voiceId) };
  });
  const withRevision = async (contentItemId: string) => {
    const current = await getContent(contentItemId);
    if (current.type !== "video") throw new ToolError("Esa pieza no es un video.");
    return current.revision;
  };
  tool("generar_imagen_escena", {
    description: "Pone una imagen (OpenAI o Unsplash) en una escena de un video guardado." + spendNote,
    input: { contentItemId: id("el video"), sceneId: id("la escena"), source: z.enum(["openai", "unsplash"]), prompt: z.string().min(3).max(1500) },
    spends: true,
  }, async ({ contentItemId, sceneId, ...input }) => call(sceneImage.POST, { method: "POST", params: { id: contentItemId, sceneId }, body: { ...input, revision: await withRevision(contentItemId) } }));
  tool("listar_animaciones", { description: "Biblioteca de animaciones del motor Canvas: cada plantilla con qué muestra, cuándo usarla, qué datos lleva y un ejemplo. Úsala para escribir el guion de crear_video_desde_guion (copia la forma de `example.plan`) o para elegir la animación de una escena con generar_plan_canvas.", input: {}, readOnly: true },
    async () => CANVAS_TEMPLATE_CATALOG.map(({ template, name, description, useFor, avoid, fields, example }) => ({ template, name, description, useFor, avoid, fields, example: { voiceover: example.voiceover, plan: example.plan } })));
  tool("generar_plan_canvas", {
    description: "Genera (o corrige con feedback) el plan del motor Canvas: 1 a 3 animaciones por escena (las escenas largas encadenan varias, una por idea), con sus datos y momentos anclados a palabras de la narración. Sin sceneId planifica todas las escenas; con sceneId y template cambia la animación principal de esa escena (ver listar_animaciones). Hazlo antes de renderizar_video; sin plan, cada escena solo muestra su título (y su foto)." + spendNote,
    input: { contentItemId: id("el video"), feedback: z.string().max(2000).optional(), sceneId: z.string().min(1).optional().describe("Escena a cambiar; va con template"), template: z.enum(CANVAS_TEMPLATES).optional().describe("Animación para esa escena") },
    spends: true,
  }, ({ contentItemId, feedback, sceneId, template }) => {
    if (Boolean(sceneId) !== Boolean(template)) throw new ToolError("sceneId y template van juntos.");
    return call(canvasPlan.POST, { method: "POST", params: { id: contentItemId }, body: { ...(feedback ? { feedback } : {}), ...(sceneId && template ? { sceneId, template } : {}) } });
  });
  tool("generar_guion_voz", { description: "Escribe el texto del narrador de cada escena de un video guardado." + spendNote, input: { contentItemId: id("el video") }, spends: true },
    async ({ contentItemId }) => call(voiceoverScript.POST, { method: "POST", params: { id: contentItemId }, body: { action: "generate", revision: await withRevision(contentItemId) } }));
  tool("listar_voces", { description: "Voces de ElevenLabs disponibles para la narración.", input: {}, readOnly: true }, () => call(voices.GET));
  tool("generar_audio_escena", {
    description: "Genera con ElevenLabs la locución de una escena (requiere su texto de narrador)." + spendNote,
    input: { contentItemId: id("el video"), sceneId: id("la escena"), voiceId: z.string().min(8).max(64).describe("Ver listar_voces"), modelId: z.string().default("eleven_multilingual_v2") },
    spends: true,
  }, async ({ contentItemId, sceneId, ...input }) => call(sceneAudio.POST, { method: "POST", params: { id: contentItemId, sceneId }, body: { ...input, revision: await withRevision(contentItemId) } }));
  tool("generar_caption_video", { description: "Escribe el caption y hashtags de un video guardado." + spendNote, input: { contentItemId: id("el video") }, spends: true },
    async ({ contentItemId }) => call(videoCaption.POST, { method: "POST", params: { id: contentItemId }, body: { action: "generate", revision: await withRevision(contentItemId) } }));
  tool("renderizar_video", {
    description: "Encola el render del video con el motor Canvas (animaciones a 60 fps; antes usa generar_plan_canvas o el video saldrá solo con títulos y fotos). Devuelve el trabajo; consulta su avance con listar_renders.",
    input: { contentItemId: id("el video") },
  }, ({ contentItemId }) => call(renderJobs.POST, { method: "POST", body: { contentItemId } }));
  tool("listar_renders", { description: "Trabajos de render con estado, progreso y el asset de salida cuando terminan.", input: { contentItemId: z.string().optional() }, readOnly: true },
    (query) => call(renderJobs.GET, { query }));
  tool("gestionar_render", { description: "Cancela un render en curso o reintenta uno fallido.", input: { id: id("el trabajo de render"), action: z.enum(["cancel", "retry"]) } },
    ({ id: job, action }) => call(renderJobItem.PATCH, { method: "PATCH", params: { id: job }, body: { action } }));

  /* --------------------------------- Cronograma --------------------------------- */

  tool("ver_calendario", { description: "Calendario de un mes: huecos de las pautas, qué pieza tiene cada uno y resumen.", input: { month: month.optional(), campaignId: z.string().optional() }, readOnly: true },
    (query) => call(schedule.GET, { query }));
  tool("listar_pautas", { description: "Pautas de publicación (días y horas por plataforma).", input: { campaignId: z.string().optional() }, readOnly: true }, (query) => call(rules.GET, { query }));
  const ruleFields = { name: z.string().min(1).max(120), platform, weekdays: z.array(z.number().int().min(0).max(6)).min(1).describe("0=domingo … 6=sábado"), times: z.array(clock).min(1).max(6), startDate: date, endDate: date.nullable().optional(), campaignId: z.string().nullable().optional(), active: z.boolean().optional() };
  tool("crear_pauta", { description: "Crea una pauta de publicación, p. ej. Instagram lunes, miércoles y viernes a las 19:00.", input: ruleFields },
    (args) => call(rules.POST, { method: "POST", body: args }));
  tool("editar_pauta", { description: "Cambia una pauta (días, horas, fechas, activa o pausada).", input: { id: id("la pauta"), ...Object.fromEntries(Object.entries(ruleFields).map(([key, schema]) => [key, schema.optional()])) } },
    ({ id: rule, ...patch }) => call(ruleItem.PATCH, { method: "PATCH", params: { id: rule }, body: patch }));
  tool("listar_publicaciones", {
    description: "Piezas planificadas en un rango de fechas. Con contentItemId dice en qué fechas está programada una pieza de la biblioteca.",
    input: { startDate: date.optional(), endDate: date.optional(), campaignId: z.string().optional(), contentItemId: z.string().optional().describe("ID de la pieza (ver listar_contenido)") },
    readOnly: true,
  }, (query) => call(posts.GET, { query }));
  // Las horas son de reloj, sin zona: las del estudio (por defecto America/Guayaquil, UTC-5).
  const postFields = {
    platform, date, time: clock.describe("Hora HH:MM, 24 h, en la zona horaria del estudio (UTC-5 por defecto)"),
    contentItemId: z.string().nullable().optional().describe("Pieza de la biblioteca (ver listar_contenido). Opcional: sin ella el hueco queda reservado; null la desvincula"),
    campaignId: z.string().nullable().optional(), title: z.string().max(200).optional(), notes: z.string().max(2000).optional(), status: z.enum(["planificada", "lista", "publicada", "omitida"]).optional(),
  };
  tool("planificar_publicacion", { description: "Programa en el calendario una pieza de la biblioteca (o un hueco sin pieza) en un día, hora y plataforma. Un hueco por plataforma, día y hora. No publica nada.", input: postFields },
    (args) => call(posts.POST, { method: "POST", body: args }));
  tool("editar_publicacion", { description: "Cambia una publicación planificada: pieza, fecha, hora, notas o estado (p. ej. marcarla como lista). contentItemId=null desvincula la pieza y deja el hueco reservado.", input: { id: id("la publicación"), ...Object.fromEntries(Object.entries(postFields).map(([key, schema]) => [key, schema.optional()])) } },
    ({ id: post, ...patch }) => call(postItem.PATCH, { method: "PATCH", params: { id: post }, body: patch }));
  tool("quitar_publicacion", { description: "Quita una publicación del calendario (desprograma la pieza). La pieza sigue en la biblioteca y, si el hueco venía de una pauta, vuelve a quedar libre.", input: { id: id("la publicación (ver listar_publicaciones)") }, destructive: true },
    ({ id: post }) => call(postItem.DELETE, { method: "DELETE", params: { id: post } }));

  /* ------------------------------- Automatizaciones ------------------------------- */

  tool("listar_automatizaciones", { description: "Automatizaciones de carruseles (las del radar están en listar_automatizaciones_radar) con su próximo hueco libre, temas pendientes y última ejecución.", input: {}, readOnly: true }, () => call(automations.GET));
  const automationFields = {
    name: z.string().min(1).max(120), ruleId: id("la pauta que rellena"), campaignId, brandKitId: z.string().nullable().optional(),
    kind: z.enum(["editable", "images"]), slides: z.number().int().min(3).max(10).optional(),
    imageSource: z.enum(["none", "unsplash", "openai", "illustration"]).optional().describe("Solo para editable"), provider: z.enum(["gemini", "openai"]).optional().describe("Solo para images"),
    topics: z.array(z.string().min(3).max(240)).max(200).optional().describe("Se usan en orden"), radarVertical: z.string().nullable().optional().describe("Vertical del radar cuando se acaba la lista"),
    daysAhead: z.number().int().min(1).max(30).optional(), active: z.boolean().optional(),
  };
  tool("crear_automatizacion", { description: "Crea una automatización que rellena los huecos libres de una pauta con carruseles en borrador (cada 15 min, uno por pasada). Nunca publica.", input: automationFields },
    (args) => call(automations.POST, { method: "POST", body: args }));
  tool("editar_automatizacion", { description: "Cambia una automatización: temas, tipo, pausarla (active=false) o reanudarla.", input: { id: id("la automatización"), ...Object.fromEntries(Object.entries(automationFields).map(([key, schema]) => [key, schema.optional()])) } },
    ({ id: automation, ...patch }) => call(automationItem.PATCH, { method: "PATCH", params: { id: automation }, body: patch }));
  tool("ejecutar_automatizacion", { description: "Ejecuta ya una automatización: genera un carrusel para su siguiente hueco libre." + spendNote, input: { id: id("la automatización") }, spends: true },
    ({ id: automation }) => call(automationRun.POST, { method: "POST", params: { id: automation } }));
  tool("historial_automatizacion", { description: "Últimas ejecuciones de una automatización (de carruseles o del radar): estado, mensaje, costo y lo que generó.", input: { id: id("la automatización") }, readOnly: true },
    ({ id: automation }) => call(automationRuns.GET, { query: { automationId: automation } }));

  /*
   * Búsquedas programadas del radar («Automatizar radar» en Automatizaciones). Pasan por las mismas
   * rutas que la pantalla, así que lo que se crea aquí aparece allí tal cual, con su historial.
   */
  tool("listar_automatizaciones_radar", { description: "Búsquedas del radar programadas (diarias, semanales o mensuales): verticales, ajustes de búsqueda, próxima ejecución y la última.", input: {}, readOnly: true },
    async () => (await call(radarAutomations.GET) as RadarAutomationRow[]).map(radarAutomationSummary));
  const radarScanFields = {
    verticals: z.array(z.string().min(1)).min(1).max(20).describe("Verticales a buscar (ver listar_verticales_radar)"),
    focus: z.string().max(300).nullable().optional().describe("Tema concreto dentro de los verticales; vacío es el barrido normal"),
    maxTopics: z.number().int().min(1).max(30).optional().describe("Tope de temas (10 por defecto)"),
    maxSearches: z.number().int().min(1).max(30).optional().describe("Tope de búsquedas por vertical: la palanca de costo (3 en la app)"),
    windowDays: z.number().int().min(1).max(90).optional().describe("Antigüedad máxima de los hechos, en días (7 por defecto)"),
    minSources: z.number().int().min(1).max(5).optional().describe("Fuentes independientes exigidas por tema (2 por defecto)"),
    searchContextSize: z.enum(["low", "medium", "high"]).optional().describe("Cuánto contenido de cada resultado entra; low es lo barato"),
    verifySources: z.boolean().optional(),
  };
  const radarScheduleFields = {
    name: z.string().min(1).max(120),
    frequency: z.enum(["day", "week", "month"]),
    time: clock.describe("Hora HH:MM, 24 h, en UTC (la app la muestra así)"),
    weekday: z.number().int().min(0).max(6).optional().describe("Solo semanal: 0=domingo … 6=sábado (lunes por defecto)"),
    monthDay: z.number().int().min(1).max(31).optional().describe("Solo mensual: si el mes no tiene ese día, usa el último"),
    active: z.boolean().optional().describe("Si se omite al crear, queda pausada"),
  };
  tool("crear_automatizacion_radar", {
    description: "Programa una búsqueda del radar que se lanza sola (diaria, semanal o mensual) y guarda los temas en el radar. Aparece en Automatizaciones. Cada ejecución gasta créditos de IA, con el tope de presupuesto de las automáticas.",
    input: { ...radarScheduleFields, ...radarScanFields },
  }, ({ name, frequency, time, weekday, monthDay, active, ...scan }) =>
    call(radarAutomations.POST, { method: "POST", body: { name, frequency, time, weekday, monthDay, active, scan: { maxSearches: 3, ...scan } } }));
  tool("editar_automatizacion_radar", {
    description: "Cambia una búsqueda programada del radar: horario, verticales, ajustes, o pausarla (active=false) y reanudarla. Solo cambia lo que se pasa.",
    input: { id: id("la búsqueda programada (ver listar_automatizaciones_radar)"), ...Object.fromEntries(Object.entries({ ...radarScheduleFields, ...radarScanFields }).map(([key, schema]) => [key, schema.optional()])) },
  }, async ({ id: automation, ...fields }) => {
    const scanKeys = Object.keys(radarScanFields);
    const scanPatch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => scanKeys.includes(key) && value !== undefined));
    const patch: Record<string, unknown> = Object.fromEntries(Object.entries(fields).filter(([key, value]) => !scanKeys.includes(key) && value !== undefined));
    // La ruta reemplaza `scan` entero: se mezcla con el actual para no perder los ajustes que no se tocan.
    if (Object.keys(scanPatch).length) {
      const current = (await call(radarAutomations.GET) as RadarAutomationRow[]).find((row) => row.id === automation);
      if (!current) throw new ToolError("La búsqueda programada no existe.");
      patch.scan = { ...current.scan, ...scanPatch };
    }
    return radarAutomationSummary(await call(radarAutomationItem.PATCH, { method: "PATCH", params: { id: automation }, body: patch }) as RadarAutomationRow);
  });
  tool("ejecutar_automatizacion_radar", { description: "Lanza ya una búsqueda programada del radar sin esperar a su hora (1-4 min). Queda en su historial de Automatizaciones." + spendNote, input: { id: id("la búsqueda programada") }, spends: true },
    ({ id: automation }) => call(radarAutomationRun.POST, { method: "POST", params: { id: automation } }));
  tool("eliminar_automatizacion_radar", { description: "Borra una búsqueda programada del radar. Los temas que ya encontró siguen en el radar. Para solo detenerla, usa editar_automatizacion_radar con active=false.", input: { id: id("la búsqueda programada") }, destructive: true },
    ({ id: automation }) => call(radarAutomationItem.DELETE, { method: "DELETE", params: { id: automation } }));

  /* ----------------------------------- Radar ----------------------------------- */

  tool("ver_radar", {
    description: "Temas que encontró el radar, con puntuación, vertical, evidencia y estado; más contadores, verticales y gasto del mes.",
    input: { status: z.enum(["nuevo", "guardado", "descartado", "usado"]).optional(), vertical: z.string().optional(), sort: z.enum(["score", "recent", "oldest"]).default("score"), limit: z.number().int().min(1).max(100).default(20) },
    readOnly: true,
  }, async (query) => {
    const result = await call(radar.GET, { query }) as Record<string, unknown> & { runs: { id: string; status: string; startedAt: string; verticals: string[]; focus: string | null }[] };
    // Sin las notas de investigación de cada corrida: pesan mucho y solo sirven para reinterpretar.
    const runs = result.runs.slice(0, 5).map(({ id: run, status, startedAt, verticals, focus }) => ({ id: run, status, startedAt, verticals, focus }));
    return { topics: result.topics, counts: result.counts, verticals: result.verticals, spend: result.spend, runs };
  });
  tool("obtener_tema_radar", { description: "Detalle de un tema del radar y las piezas creadas a partir de él.", input: { id: id("el tema") }, readOnly: true },
    ({ id: topic }) => call(radarTopic.GET, { params: { id: topic } }));
  tool("cambiar_estado_tema", { description: "Marca un tema del radar como guardado, descartado, usado o nuevo.", input: { id: id("el tema"), status: z.enum(["nuevo", "guardado", "descartado", "usado"]) } },
    ({ id: topic, status }) => call(radarTopic.PATCH, { method: "PATCH", params: { id: topic }, body: { status } }));
  tool("lanzar_radar", {
    description: "Lanza una búsqueda del radar en la web (los verticales se buscan a la vez: 1-3 min, 4 como mucho; cancelable con cancelar_radar). Sin verticales, recorre los activos; `focus` dirige la búsqueda a un tema concreto." + spendNote,
    input: { verticals: z.array(z.string()).default([]), focus: z.string().max(300).optional(), windowDays: z.number().int().min(1).max(90).default(7), maxTopics: z.number().int().min(1).max(30).default(10) },
    spends: true,
  }, (args) => call(radarRun.POST, { method: "POST", body: args }));
  tool("cancelar_radar", {
    description: "Cancela la búsqueda del radar en marcha (o la indicada): corta las llamadas en curso para no pagar lo que faltaba y libera el radar. Sin runId cancela la que esté corriendo.",
    input: { runId: z.string().optional() },
  }, async ({ runId }) => {
    const run = runId ?? (await call(radar.GET, { query: { limit: 1 } }) as { runs: { id: string; status: string }[] }).runs.find((item) => item.status === "running")?.id;
    if (!run) throw new ToolError("No hay ninguna búsqueda del radar en marcha.");
    const cancelled = await call(radarCancel.POST, { method: "POST", params: { id: run } }) as { id: string; status: string; error: string | null };
    return { runId: cancelled.id, status: cancelled.status, detalle: cancelled.error };
  });
  tool("reinterpretar_radar", {
    description: "Vuelve a leer las notas de una búsqueda ya pagada del radar con otros ajustes (más temas, otro umbral de fuentes u otro modelo) sin buscar de nuevo. Cuesta céntimos. Sin runId usa la última corrida (ver_radar devuelve las corridas)." + spendNote,
    input: { runId: z.string().optional(), maxTopics: z.number().int().min(1).max(30).default(10), minSources: z.number().int().min(1).max(3).default(2), verifySources: z.boolean().default(true), structuringModel: z.string().optional() },
    spends: true,
  }, async ({ runId, ...settings }) => {
    const run = runId ?? (await call(radar.GET, { query: { limit: 1 } }) as { runs: { id: string }[] }).runs[0]?.id;
    if (!run) throw new ToolError("El radar todavía no tiene búsquedas que reinterpretar.");
    return call(radarRestructure.POST, { method: "POST", params: { id: run }, body: settings });
  });
  tool("listar_verticales_radar", { description: "Verticales que vigila el radar.", input: {}, readOnly: true }, () => call(watchlist.GET));
  const watchFields = { vertical: z.string().min(2).max(80), offering: z.string().min(3).max(600).describe("Qué vende la agencia en este vertical"), audience: z.string().max(200).optional(), brandKitId: z.string().nullable().optional(), active: z.boolean().optional() };
  tool("crear_vertical_radar", { description: "Agrega un vertical a la vigilancia del radar.", input: watchFields }, (args) => call(watchlist.POST, { method: "POST", body: args }));
  tool("editar_vertical_radar", { description: "Cambia un vertical del radar o lo pausa (active=false).", input: { id: id("el vertical"), ...Object.fromEntries(Object.entries(watchFields).map(([key, schema]) => [key, schema.optional()])) } },
    ({ id: entry, ...patch }) => call(watchlistItem.PATCH, { method: "PATCH", params: { id: entry }, body: patch }));

  /* ---------------------------- Costos y métricas ---------------------------- */

  tool("ver_solicitud", { description: "Estado de una generación encolada (pendiente, aprobada, en_curso, completada, fallida o rechazada), su registro de pasos y, al terminar, su resultado.", input: { id: id("la solicitud (solicitudId)") }, readOnly: true },
    ({ id: request }) => getGenerationRequest(request));
  tool("listar_cola", { description: "Generaciones encoladas, de la más reciente a la más antigua, con su estado. Úsala antes de pedir otra para no repetir lo que ya espera aprobación o está en curso.", input: {}, readOnly: true },
    async () => (await listGenerationRequests(30)).map(({ id: request, tool: name, status, createdAt, updatedAt, args, error }) => ({ id: request, tool: name, status, createdAt, updatedAt, topic: args.topic ?? null, error })));
  tool("ver_costos", { description: "Gasto de IA del mes por operación, proveedor y pieza.", input: { month: month.optional() }, readOnly: true }, (query) => call(costs.GET, { query }));
  tool("ver_metricas", {
    description: "Métricas de las plataformas conectadas (Search Console, Analytics, TikTok…).",
    input: { platform: z.string().optional(), dimension: z.string().optional(), days: z.number().int().min(1).max(365).optional(), limit: z.number().int().min(1).max(500).optional() },
    readOnly: true,
  }, (query) => call(analytics.GET, { query }));
  tool("sincronizar_metricas", { description: "Trae las métricas recientes de las plataformas conectadas.", input: { days: z.number().int().min(1).max(90).optional() } },
    (args) => call(analyticsSync.POST, { method: "POST", body: args }));

  return { server, runners };
}
