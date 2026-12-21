"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Minus, Undo2, Redo2, Save, ArrowLeft, ArrowRight, Copy, Trash2, Image as ImageIcon, FileArchive, Link2, Download, Ellipsis, LayoutGrid, Type, Palette, X } from "lucide-react";
import type { CarouselDocument } from "@content-gen/domain/carousel";
import { AppSidebar } from "@/components/app-sidebar";
import { WorkspacePanel } from "@/components/workspace-panel";
import { CarouselGenerator } from "@/components/carousel-generator";
import { BRAND_FROM_CAMPAIGN, BrandSelect, type BrandOption } from "@/components/brand-select";
import { CarouselImagePanel } from "@/components/carousel-image-panel";
import { CarouselCanvas } from "@/components/carousel-canvas";
import { LayoutVariantPicker } from "@/components/editor/layout-picker";
import { SlideLookContext, SlideRenderer } from "@/components/slide-renderer";
import { CarouselExportSheet, CarouselFrame, carouselFixture, type CarouselBackground, type CarouselFont, type CarouselPlatform, type CarouselTheme } from "@/components/carousel-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Notice, noticeError, noticeOk, type NoticeState } from "@/components/ui/notice";
import { cn } from "@/lib/utils";
import { colorThemes, fontThemes } from "@/lib/themes";
import { DEFAULT_IMAGE_FRAME, LIST_LAYOUTS, slideTextFields, withTextOverride } from "@/lib/carousel-elements";
import { carouselAccent, carouselBrandSettings, carouselPrimary, DEFAULT_CAROUSEL_STYLE, dropCarouselExportGrain, type CarouselStyle } from "@/lib/carousel-appearance";
import { SLIDE_ICONS } from "@/components/slides/icons";
import { useRadarTopic } from "@/lib/use-radar-topic";
import { useRequestedContentId } from "@/lib/use-requested-content-id";

type Slide = typeof carouselFixture.slides[number];
type TextOverride = NonNullable<Slide["textOverrides"]>[string];
type Campaign = { id: string; name: string; brief: string | { topic: string; audience: string; tone: string }; brandKitId: string | null };
type Brand = BrandOption;
type Stored = { id: string; revision: number; campaignId: string; campaignName?: string; updatedAt?: string; document: { data: unknown } };


/** El nombre interno del layout no es el nombre del layout: la pantalla está en español. */
const LAYOUT_LABEL: Record<Slide["layout"], string> = {
  cover: "Portada", content: "Contenido", list: "Lista", bigNumber: "Número grande", quote: "Cita",
  split: "Dividido", imageOverlay: "Imagen de fondo", timeline: "Línea de tiempo", statGrid: "Rejilla de datos", cta: "Cierre (CTA)",
};

const THEME_LABEL: Record<CarouselTheme, string> = { green: "Verde", blue: "Azul", purple: "Morado", orange: "Naranja", red: "Rojo", pink: "Rosa", teal: "Turquesa", yellow: "Amarillo" };
/** Instagram corta el caption a la vista en ~125 caracteres; pasados 300 ya casi nadie lo lee. */
const CAPTION_LIMIT = 300;

/** Si el layout dibuja una foto. En los demás la foto no se ve aunque exista. */
const slideUsesPhoto = (slide: Slide) => slide.layout === "split" || slide.layout === "imageOverlay" || slide.imagePosition === "background" || (slide.layout === "content" && /image-(left|right)/.test(slide.layoutVariant ?? ""));

function PanelSection({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function IconAction({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={cn("flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30 [&_svg]:size-4", danger && "hover:bg-destructive/10 hover:text-destructive")}>
      {children}
    </button>
  );
}

function Swatch({ color, label, selected, onClick, brand }: { color: string; label: string; selected: boolean; onClick: () => void; brand?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={selected} aria-label={label} title={label} onClick={onClick}
      className={cn("relative h-7 w-7 rounded-full border border-black/10 transition-transform hover:scale-110", selected && "ring-2 ring-foreground ring-offset-2 ring-offset-background")} style={{ background: color }}>
      {brand ? <span aria-hidden className="absolute -right-1 -top-1 rounded-full bg-foreground px-1 text-[8px] font-bold leading-3 text-background">M</span> : null}
    </button>
  );
}

/**
 * Lo que se compara para saber si hay cambios sin guardar. Es exactamente lo que se persiste:
 * si entrara algo más —el tema visual, por ejemplo— la pieza aparecería sucia sin haberla tocado.
 */
const snapshotOf = (slides: Slide[], platform: CarouselPlatform, caption: CarouselDocument["caption"], style: CarouselStyle = DEFAULT_CAROUSEL_STYLE, topic = carouselFixture.topic) =>
  JSON.stringify({ slides, platform, caption, style, topic });

/** Nombre con el que se reconoce un documento guardado. El identificador no es un nombre. */
function storedLabel(item: Stored) {
  const data = item.document.data as { topic?: unknown; slides?: { title?: unknown }[] } | null;
  const topic = typeof data?.topic === "string" ? data.topic.trim() : "";
  const first = typeof data?.slides?.[0]?.title === "string" ? (data.slides[0].title as string).trim() : "";
  // El tema de ejemplo no distingue nada: si es ese, manda el titular de la portada.
  const name = (topic && topic !== carouselFixture.topic ? topic : first || topic) || "Sin título";
  // Varias piezas pueden llamarse igual: la campaña y la fecha las separan.
  const date = item.updatedAt ? new Date(item.updatedAt).toLocaleDateString("es", { day: "numeric", month: "short" }) : "";
  return [name, item.campaignName, date].filter(Boolean).join(" · ");
}
const NEW = "new";
const NONE = "none";

export default function CarouselPage() {
  const [slides, setSlides] = useState<Slide[]>(carouselFixture.slides);
  const [active, setActive] = useState(0);
  const [past, setPast] = useState<Slide[][]>([]);
  const [future, setFuture] = useState<Slide[][]>([]);
  const [platform, setPlatform] = useState<CarouselPlatform>("instagram");
  const [theme, setTheme] = useState<CarouselTheme>("green");
  const [font, setFont] = useState<CarouselFont>("poster");
  const [background, setBackground] = useState<CarouselBackground>("aura");
  const [customColor, setCustomColor] = useState<string>();
  // Claro y con formas por defecto: el estilo editorial de las plantillas de referencia.
  const [surface, setSurface] = useState<"light" | "dark" | "brand" | "neon">("light");
  const [decor, setDecor] = useState(true);
  const [themeTouched, setThemeTouched] = useState(false);
  const [caption, setCaption] = useState(carouselFixture.caption);
  // Nombre con el que aparece en la biblioteca: el tema generado, o lo que escribas.
  const [topic, setTopic] = useState(carouselFixture.topic);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [stored, setStored] = useState<Stored[]>([]);
  const [campaignId, setCampaignId] = useState(NONE);
  const [brandChoice, setBrandChoice] = useState(BRAND_FROM_CAMPAIGN);
  const [contentId, setContentId] = useState("");
  const [documentInstance, setDocumentInstance] = useState(0);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<NoticeState>(null);
  // Contra qué se compara «sin guardar». Arranca con la pieza de ejemplo: recién abierta no hay
  // nada que perder, y marcarla como sucia enseñaría a ignorar el aviso desde el primer segundo.
  const [savedSnapshot, setSavedSnapshot] = useState(() => snapshotOf(carouselFixture.slides, "instagram", carouselFixture.caption));
  const [busy, setBusy] = useState("");
  const [remixUrl, setRemixUrl] = useState("");
  const [remixCount, setRemixCount] = useState(6);
  const [tool, setTool] = useState("templates");
  const [textField, setTextField] = useState("");
  const [selection, setSelection] = useState<{ slideId: string; element: string } | null>(null);
  const [measuredFontSize, setMeasuredFontSize] = useState(8);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [showSocialPreview, setShowSocialPreview] = useState(false);
  const activeThumbnail = useRef<HTMLButtonElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const current = slides[active];
  const selectedElement = selection?.slideId === current.id ? selection.element : null;
  const document = { ...carouselFixture, topic: topic.trim() || carouselFixture.topic, slides, platform, caption };
  const style: CarouselStyle = { theme, themeTouched, customColor, font, background, surface, decor, brandKitId: brandChoice === BRAND_FROM_CAMPAIGN ? undefined : brandChoice };
  const dirty = snapshotOf(slides, platform, caption, style, topic) !== savedSnapshot;
  const selectedCampaign = campaigns.find((campaign) => campaign.id === campaignId);
  // La marca elegida a mano manda; si no, la de la campaña. Es la que la IA usa y la que tiñe los slides.
  const brandId = style.brandKitId ?? selectedCampaign?.brandKitId ?? undefined;
  const activeBrand = brands.find((brand) => brand.id === brandId);
  const brandColor = activeBrand?.primaryColor;
  // Manda el color que se eligió a mano: personalizado, luego un preset; si no se tocó, el de la marca.
  const accentColor = carouselAccent(style, brandColor);
  const primaryColor = carouselPrimary(theme, accentColor);
  const brandSettings = carouselBrandSettings(activeBrand);

  async function refresh() {
    const [campaignResponse, contentResponse, brandResponse] = await Promise.all([fetch("/api/campaigns"), fetch("/api/content-items?type=carousel"), fetch("/api/brand-kits")]);
    setCampaigns(await campaignResponse.json());
    setStored(await contentResponse.json());
    setBrands(await brandResponse.json());
  }
  useEffect(() => { void refresh(); }, []);

  const requestedId = useRequestedContentId();
  // Llegada desde el radar: el encargo se arma con el tema y sus fuentes, no solo con el titular.
  const radar = useRadarTopic("carousel");
  const radarTopic = radar.brief?.topic;
  const radarContext = radar.brief?.context;
  const campaignBrief = selectedCampaign?.brief;
  const brief = useMemo(() => radarTopic
    ? { topic: radarTopic, audience: "", tone: "", context: radarContext }
    : typeof campaignBrief === "object" ? campaignBrief : undefined,
  [radarTopic, radarContext, campaignBrief]);
  useEffect(() => {
    if (!requestedId || contentId === requestedId) return;
    const item = stored.find((entry) => entry.id === requestedId);
    if (item) load(item);
    else if (stored.length) setNotice(noticeError("Ese contenido no está disponible: puede estar archivado."));
  }, [requestedId, stored]);

  // El trabajo vive en memoria hasta que se guarda, y el historial de deshacer también: una
  // recarga se lo lleva entero sin preguntar. El navegador solo deja avisar, así que se avisa.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Autoguardado: 2 s después del último cambio, si hay campaña. Sin campaña no hay dónde guardarlo.
  const saving = useRef(false);
  const autosave = useRef(save); autosave.current = save;
  useEffect(() => {
    if (!dirty || campaignId === NONE) return;
    const timer = setTimeout(() => void autosave.current(true), 2000);
    return () => clearTimeout(timer);
  }, [dirty, campaignId, slides, caption, topic, platform, theme, themeTouched, customColor, font, background, surface, decor, brandChoice]);

  // Atajos del original: Ctrl+Z deshacer, Ctrl+Y o Ctrl+Shift+Z rehacer.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (target?.isContentEditable || tag === "input" || tag === "textarea") return;
      if (event.key === "z" && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (event.key === "y" || (event.key === "z" && event.shiftKey)) { event.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  useEffect(() => {
    const thumbnail = activeThumbnail.current;
    const strip = thumbnail?.parentElement;
    if (!thumbnail || !strip) return;
    const left = thumbnail.offsetLeft;
    const right = left + thumbnail.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
  }, [active, slides.length, platform]);

  function commit(next: Slide[]) { setPast((value) => [...value.slice(-24), slides]); setSlides(next); setFuture([]); }
  function update(field: string, value: string) {
    if (current[field] === value) return;
    commit(slides.map((slide, index) => index === active ? { ...slide, [field]: value } : slide));
  }
  function duplicate() { const next = { ...current, id: crypto.randomUUID(), title: current.title ? `${current.title} (copia)` : current.title }; commit([...slides.slice(0, active + 1), next, ...slides.slice(active + 1)]); setActive(active + 1); }
  function create() { const next = { ...current, id: crypto.randomUUID(), title: "Nueva idea", content: "Escribe una idea clara.", layout: "content" as const, addedImages: undefined, textOverrides: undefined }; commit([...slides, next]); setActive(slides.length); }
  function replaceCurrent(next: Slide) {
    if (next !== current) commit(slides.map((slide, index) => index === active ? next : slide));
  }
  function remove() { if (slides.length < 2) return; commit(slides.filter((_, index) => index !== active)); setActive(Math.max(0, active - 1)); }
  function move(offset: number) { const target = active + offset; if (target < 0 || target >= slides.length) return; const next = [...slides]; [next[active], next[target]] = [next[target], next[active]]; commit(next); setActive(target); }
  /**
   * Los elementos de una slide de lista. El marco de preview aceptaba `onUpdateListItem` desde
   * el principio y nadie se lo pasaba, así que `list`, `timeline` y `statGrid` eran de solo
   * lectura: se generaban con IA y ya no había forma de tocarlos.
   */
  const patchList = (mutate: (items: { emoji: string; text: string }[]) => { emoji: string; text: string }[]) =>
    commit(slides.map((slide, index) => index === active ? { ...slide, listItems: mutate([...(slide.listItems ?? [])]) } : slide));
  const updateListItem = (index: number, text: string) => patchList((items) => items.map((item, position) => position === index ? { ...item, text } : item));
  const updateListEmoji = (index: number, emoji: string) => patchList((items) => items.map((item, position) => position === index ? { ...item, emoji } : item));
  const addListItem = () => patchList((items) => [...items, { emoji: String(items.length + 1).padStart(2, "0"), text: "" }]);
  function removeListItem(index: number) {
    const textOverrides = current.textOverrides && Object.fromEntries(Object.entries(current.textOverrides).flatMap(([key, value]) => {
      const position = Number(key);
      if (position === index) return [];
      return [[position > index ? String(position - 1) : key, value]];
    }));
    replaceCurrent({ ...current, listItems: current.listItems?.filter((_, position) => position !== index), textOverrides });
    setSelection(null);
  }

  const imageTarget = useRef({ slides, commit, activeId: current.id, documentInstance });
  imageTarget.current = { slides, commit, activeId: current.id, documentInstance };
  function applyImage(url: string, source: "dalle" | "unsplash" | "upload" | "illustration") {
    const latest = imageTarget.current;
    if (latest.documentInstance === documentInstance && latest.slides.some((slide) => slide.id === current.id)) {
      latest.commit(latest.slides.map((slide) => slide.id === current.id ? { ...slide, imageUrl: url || undefined, imageSource: url ? source : undefined } : slide));
    }
  }
  function applyAddedImage(url: string, source: "dalle" | "unsplash" | "upload" | "illustration") {
    const latest = imageTarget.current;
    const target = latest.slides.find((slide) => slide.id === current.id);
    if (!target || latest.documentInstance !== documentInstance) return;
    const id = selectedImage?.id ?? crypto.randomUUID();
    const previous = target.addedImages ?? [];
    const image = { id, url, source, frame: selectedImage?.frame ?? DEFAULT_IMAGE_FRAME };
    const addedImages = !url ? previous.filter((item) => item.id !== id)
      : selectedImage ? previous.map((item) => item.id === id ? { ...item, url, source } : item) : [...previous, image];
    latest.commit(latest.slides.map((slide) => slide.id === target.id ? { ...slide, addedImages } : slide));
    if (latest.activeId === target.id) setSelection(url ? { slideId: target.id, element: `image:${id}` } : null);
  }

  function deleteAddedImage(id: string) {
    replaceCurrent({ ...current, addedImages: current.addedImages?.filter((image) => image.id !== id) });
    setSelection(null);
  }
  function setCaptionText(text: string) { setCaption((value) => ({ ...value, text })); }
  function setHashtags(value: string) { setCaption((current) => ({ ...current, hashtags: value.split(/[\s,]+/).map((tag) => tag.trim()).filter(Boolean).map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)) })); }
  async function exportCarousel(format: "png" | "zip") {
    setBusy(format);
    try {
      // Se capturan las slides reales (renderizadas fuera de pantalla), no un dibujo aparte del servidor.
      const { domToPng } = await import("modern-screenshot");
      await window.document.fonts.ready;
      const nodes = [...window.document.querySelectorAll<HTMLElement>("[data-export-slide]")].slice(0, format === "png" ? 1 : undefined);
      const images = [];
      for (const node of nodes) images.push(await domToPng(node, { scale: 3, onCloneEachNode: dropCarouselExportGrain }));
      const response = await fetch("/api/carousels/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document, format, images }) });
      if (!response.ok) { const payload = await response.json().catch(() => null); throw new Error(payload?.error ?? "No se pudo exportar."); }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url; anchor.download = `carousel.${format}`;
      window.document.body.appendChild(anchor); anchor.click(); anchor.remove();
      URL.revokeObjectURL(url);
      setDownloadOpen(false);
      setNotice(noticeOk(format === "png" ? "Portada exportada como PNG." : "Carrusel exportado como ZIP (incluye caption.txt)."));
    } catch (error) { setNotice(noticeError(error instanceof Error ? error.message : "No se pudo exportar.")); }
    finally { setBusy(""); }
  }
  async function slideAction(action: "regenerate" | "add") {
    setBusy(action);
    try {
      const response = await fetch("/api/carousels/slides", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, document, index: active, brandKitId: brandId }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No se pudo modificar la slide.");
      const next = payload.document as CarouselDocument;
      commit(next.slides); setCaption(next.caption);
      setActive(action === "add" ? next.slides.findIndex((slide) => !slides.some(({ id }) => id === slide.id)) : active);
      setOptionsOpen(false);
      setNotice(noticeOk(action === "regenerate" ? "Slide regenerada con IA." : "Slide añadida antes del cierre."));
    } catch (error) { setNotice(noticeError(error instanceof Error ? error.message : "No se pudo modificar la slide.")); }
    finally { setBusy(""); }
  }
  async function remix() {
    setBusy("remix");
    try {
      const response = await fetch("/api/carousels/remix", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: remixUrl, slideCount: remixCount }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "No se pudo crear el remix.");
      applyGenerated(payload.document);
      setNotice(noticeOk("Remix generado desde la URL. Revísalo y guárdalo."));
    } catch (error) { setNotice(noticeError(error instanceof Error ? error.message : "No se pudo crear el remix.")); }
    finally { setBusy(""); }
  }
  function undo() { const previous = past.at(-1); if (!previous) return; setPast((value) => value.slice(0, -1)); setFuture((value) => [slides, ...value].slice(0, 25)); setSlides(previous); setActive(Math.min(active, previous.length - 1)); }
  function redo() { const next = future[0]; if (!next) return; setFuture((value) => value.slice(1)); setPast((value) => [...value.slice(-24), slides]); setSlides(next); setActive(Math.min(active, next.length - 1)); }
  function load(item: Stored) {
    const data = item.document.data as { slides?: Slide[]; platform?: CarouselPlatform; caption?: CarouselDocument["caption"]; style?: Partial<CarouselStyle>; topic?: string };
    if (!Array.isArray(data.slides)) return setNotice(noticeError("Este contenido todavía no usa CarouselDocument v1."));
    const platform = data.platform ?? "instagram";
    const caption = data.caption ?? carouselFixture.caption;
    setSlides(data.slides); setPlatform(platform); setCaption(caption); setContentId(item.id); setRevision(item.revision); setCampaignId(item.campaignId); setActive(0); setPast([]); setFuture([]);
    setDocumentInstance((value) => value + 1);
    setSelection(null);
    const loaded = { ...DEFAULT_CAROUSEL_STYLE, ...data.style };
    setBrandChoice(loaded.brandKitId ?? BRAND_FROM_CAMPAIGN);
    setTheme(loaded.theme); setThemeTouched(loaded.themeTouched); setCustomColor(loaded.customColor); setFont(loaded.font); setBackground(loaded.background); setSurface(loaded.surface); setDecor(loaded.decor);
    // Lo recién cargado es exactamente lo guardado: la pieza empieza limpia.
    const name = data.topic ?? carouselFixture.topic; setTopic(name);
    setSavedSnapshot(snapshotOf(data.slides, platform, caption, loaded, name));
    setNotice(noticeOk(`Cargado: ${storedLabel(item)}`));
  }
  function applyGenerated(generated: CarouselDocument) {
    setTopic(generated.topic);
    // Reemplaza el carrusel abierto (mismo documento, se autoguarda encima). Se puede deshacer con Ctrl+Z.
    commit(generated.slides); setPlatform(generated.platform); setCaption(generated.caption); setActive(0);
    setOptionsOpen(false);
  }
  async function save(auto = false) {
    if (campaignId === NONE) return auto ? undefined : setNotice(noticeError("Selecciona una campaña antes de guardar."));
    if (saving.current) return;
    saving.current = true;
    try { await persist(auto); } finally { saving.current = false; }
  }
  async function persist(auto: boolean) {
    const snapshot = snapshotOf(slides, platform, caption, style, topic);
    const data = { ...document, style };
    const body = contentId ? { revision, campaignId, type: "carousel", document: { schemaVersion: 1, data } } : { campaignId, type: "carousel", document: { schemaVersion: 1, data } };
    const response = await fetch(contentId ? `/api/content-items/${contentId}` : "/api/content-items", { method: contentId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const saved = await response.json();
    if (!response.ok) return setNotice(noticeError(typeof saved.error === "string" ? saved.error : "No se pudo guardar."));
    const created = !contentId;
    setContentId(saved.id); setRevision(saved.revision); setCampaignId(saved.campaignId);
    setSavedSnapshot(snapshot);
    // La URL apunta a la pieza: recargar o compartir el enlace la vuelve a abrir.
    if (created) window.history.replaceState(null, "", `/carousel?id=${saved.id}`);
    // Trazabilidad con el tema del radar, si la pieza salió de uno. No bloquea el guardado.
    if (created) await radar.link(saved.id);
    if (!auto) setNotice(noticeOk("Guardado en la biblioteca central."));
    if (created || !auto) await refresh();
  }
  const textFields = slideTextFields(current);
  const listItems = LIST_LAYOUTS.has(current.layout) ? current.listItems ?? [] : null;
  const itemIndex = textField && listItems?.[Number(textField)] ? Number(textField) : -1;
  const item = listItems?.[itemIndex];
  const selectedField = textFields.find(({ field }) => field === textField) ?? textFields[0];
  const selectedImage = current.addedImages?.find((image) => `image:${image.id}` === selectedElement);
  const selectedText = selectedElement && !selectedElement.startsWith("image:") ? selectedElement : null;
  const textOverride = selectedText ? current.textOverrides?.[selectedText] : undefined;
  const fontSize = textOverride?.fontSize ?? measuredFontSize;
  const selectedIcon = current.icon ?? (surface === "neon" && current.layout === "cover" ? "asterisk" : "");
  const aspect = platform === "tiktok" ? "aspect-[9/16]" : "aspect-[4/5]";
  const slideProps = { platform, activePrimary: primaryColor, fontTheme: font, bgStyle: background, brand: brandSettings };
  const previewProps = { document, platform, theme, font, background, accentColor, surface, decor, brand: brandSettings };

  function selectElement(element: string | null) {
    setSelection(element ? { slideId: current.id, element } : null);
    if (!element) return;
    if (element.startsWith("image:")) setTool("image");
    else {
      setTool("text");
      setTextField(element);
    }
  }

  function selectCanvasText(field: string, focus: boolean) {
    selectElement(field);
    if (focus) requestAnimationFrame(() => textInput.current?.focus());
  }

  function updateTextOverride(patch: Partial<TextOverride>) {
    if (!selectedText) return;
    replaceCurrent(withTextOverride(current, selectedText, patch));
  }

  function changeFontSize(size: number) {
    const next = Math.round(Math.min(100, Math.max(1, size)) * 10) / 10;
    if (next === fontSize) return;
    const frame = textOverride?.frame;
    updateTextOverride({
      fontSize: next,
      ...(frame && next > fontSize ? { frame: { ...frame, height: Math.min(100 - frame.y, frame.height * next / fontSize) } } : null),
    });
  }

  return (
    <div className="min-h-screen bg-background">
      <AppSidebar />
      <div className="pt-14 transition-[padding] duration-300 md:pl-(--sidebar-w)">
        <main className="mx-auto flex w-full max-w-[1800px] flex-col gap-3 p-3 sm:p-4 lg:h-[calc(100dvh-3.5rem)]"
          onKeyDown={(event) => { if (event.key === "Escape" && !optionsOpen && !downloadOpen) setSelection(null); }}>
          <header className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="min-w-0 flex-1">
              <h1 className="text-sm font-semibold">Editor de carrusel</h1>
              <p className="truncate text-xs text-muted-foreground" title={topic}>
                {topic || "Sin título"}
                {dirty ? (campaignId === NONE ? " · Sin guardar" : " · Guardando…") : contentId ? " · Guardado" : ""}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <IconAction label="Deshacer (Ctrl+Z)" onClick={undo} disabled={!past.length}><Undo2 /></IconAction>
              <IconAction label="Rehacer (Ctrl+Y)" onClick={redo} disabled={!future.length}><Redo2 /></IconAction>
              <Sheet open={optionsOpen} onOpenChange={setOptionsOpen}>
                <SheetTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Más opciones" title="Más opciones"><Ellipsis /></Button></SheetTrigger>
                <SheetContent contentClassName="w-full sm:max-w-md" className="overflow-y-auto p-5">
                  <SheetTitle className="pr-8">Más opciones</SheetTitle>
                  <details open>
                    <summary className="cursor-pointer py-2 text-sm font-medium">Documento</summary>
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Documento</Label>
                        <Select
                          value={contentId || NEW}
                          onValueChange={(value) => {
                            if (value === NEW) { setContentId(""); setRevision(0); setDocumentInstance((instance) => instance + 1); return; }
                            const item = stored.find((entry) => entry.id === value);
                            if (item) load(item);
                          }}
                        >
                          <SelectTrigger aria-label="Documento" className="h-9"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NEW}>Nuevo (se guarda como carrusel nuevo)</SelectItem>
                            {stored.map((item) => <SelectItem key={item.id} value={item.id}>{storedLabel(item)}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="carousel-name" className="text-[10px] uppercase tracking-wider text-muted-foreground">Nombre</Label>
                        <Input id="carousel-name" className="h-9" value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="Cómo se llama en la biblioteca" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Campaña</Label>
                        <Select value={campaignId} onValueChange={(value) => { setCampaignId(value); setThemeTouched(false); }}>
                          <SelectTrigger aria-label="Campaña" className="h-9"><SelectValue placeholder="Selecciona" /></SelectTrigger>
                          <SelectContent>
                            {campaigns.map((campaign) => <SelectItem key={campaign.id} value={campaign.id}>{campaign.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <BrandSelect brands={brands} choice={brandChoice} active={activeBrand} onChange={(value) => { setBrandChoice(value); setThemeTouched(false); }} className="space-y-1.5" />
                      <Button variant="outline" className="w-full" onClick={() => void save()}><Save className="h-4 w-4" /> Guardar</Button>
                    </div>
                  </details>
                  <details>
                    <summary className="cursor-pointer border-t pt-3 pb-2 text-sm font-medium">Generar con IA</summary>
                    <CarouselGenerator campaignId={campaignId === NONE ? undefined : campaignId} brandKitId={brandId} brief={brief} onGenerated={applyGenerated} onNotice={setNotice} />
                    <div className="mt-4 grid gap-2">
                      <Button variant="outline" disabled={Boolean(busy) || slides.length >= 20} onClick={() => void slideAction("add")}>{busy === "add" ? "Añadiendo…" : "Añadir diapositiva con IA"}</Button>
                      <Button variant="outline" disabled={Boolean(busy)} onClick={() => void slideAction("regenerate")}>{busy === "regenerate" ? "Reescribiendo…" : "Reescribir diapositiva con IA"}</Button>
                      <Button variant="link" className="whitespace-normal" asChild><Link href="/ai-carousel" target="_blank" rel="noopener">Dibujar diapositivas completas (nueva pestaña)</Link></Button>
                    </div>
                  </details>
                  <details>
                    <summary className="cursor-pointer border-t pt-3 pb-2 text-sm font-medium">Remix desde URL</summary>
                    <div className="space-y-3">
                      <Input id="remix-url" aria-label="URL para remix" className="h-9" value={remixUrl} onChange={(event) => setRemixUrl(event.target.value)} placeholder="https://ejemplo.com/articulo" />
                      <div className="flex items-end gap-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="remix-slides" className="text-xs text-muted-foreground">Diapositivas</Label>
                          <Input id="remix-slides" className="h-9 w-20" type="number" min={3} max={20} value={remixCount} onChange={(event) => setRemixCount(Number(event.target.value))} />
                        </div>
                        <Button variant="outline" className="flex-1" disabled={Boolean(busy) || remixUrl.trim().length < 8} onClick={() => void remix()}>
                          <Link2 className="h-4 w-4" /> {busy === "remix" ? "Creando remix…" : "Crear remix"}
                        </Button>
                      </div>
                    </div>
                  </details>
                  <details>
                    <summary className="cursor-pointer border-t pt-3 pb-2 text-sm font-medium">Texto de la publicación</summary>
                    <PanelSection title="Descripción" aside={<span className={cn("text-xs tabular-nums", caption.text.length > CAPTION_LIMIT ? "text-amber-600" : "text-muted-foreground")}>{caption.text.length}/{CAPTION_LIMIT}</span>}>
                      <Textarea aria-label="Descripción de la publicación" value={caption.text} onChange={(event) => setCaptionText(event.target.value)} rows={4} placeholder="Texto corto que acompaña la publicación…" />
                      <Input aria-label="Hashtags" className="h-9" value={caption.hashtags.join(" ")} onChange={(event) => setHashtags(event.target.value)} placeholder="#contenido #diseño" />
                    </PanelSection>
                  </details>
                  <div className="space-y-3 border-t pt-3">
                    <Button variant="outline" className="w-full" aria-expanded={showSocialPreview} onClick={() => setShowSocialPreview(!showSocialPreview)}>Vista previa en redes</Button>
                    {showSocialPreview ? <CarouselFrame {...previewProps} activeSlide={active} onSlideChange={setActive} /> : null}
                    <Button variant="link" asChild><Link href="/automations" target="_blank" rel="noopener">Automatizaciones (nueva pestaña)</Link></Button>
                  </div>
                </SheetContent>
              </Sheet>
              <Sheet open={downloadOpen} onOpenChange={setDownloadOpen}>
                <SheetTrigger asChild><Button disabled={Boolean(busy)}><Download /> Exportar</Button></SheetTrigger>
                <SheetContent contentClassName="w-full sm:max-w-sm" className="p-5">
                  <SheetTitle className="pr-8">Exportar carrusel</SheetTitle>
                  <Button variant="outline" disabled={Boolean(busy)} onClick={() => void exportCarousel("zip")}><FileArchive /> {busy === "zip" ? "Exportando…" : "Carrusel completo (ZIP)"}</Button>
                  <Button variant="outline" disabled={Boolean(busy)} onClick={() => void exportCarousel("png")}><ImageIcon /> {busy === "png" ? "Exportando…" : "Solo portada (PNG)"}</Button>
                </SheetContent>
              </Sheet>
            </div>
          </header>

          <Notice notice={notice} onDismiss={() => setNotice(null)} />

          <SlideLookContext.Provider value={{ surface, decor }}>
            <div className="grid min-h-0 min-w-0 flex-1 gap-3 lg:grid-cols-[18rem_minmax(0,1fr)]">
              <WorkspacePanel>
                <Tabs value={tool} onValueChange={setTool} className="h-full gap-0">
                  <TabsList aria-label="Herramientas de edición" className="h-auto shrink-0 justify-between rounded-none border-0 border-b bg-transparent p-1.5">
                    {([
                      ["templates", "Plantillas", LayoutGrid],
                      ["text", "Texto", Type],
                      ["image", "Imagen", ImageIcon],
                      ["style", "Fondo", Palette],
                    ] as const).map(([key, label, Icon]) => (
                      <TabsTrigger key={key} value={key} className="min-w-0 flex-1 flex-col gap-1 px-1 py-2 text-[11px]">
                        <Icon className="size-4" aria-hidden /> {label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  <TabsContent value="templates" className="min-h-0 space-y-2 overflow-y-auto p-3">
                    <LayoutVariantPicker key={current.layout} slide={current} activePrimary={primaryColor} selectedBgStyle={background} onChange={(variant) => update("layoutVariant", variant)} />
                    <div className="grid auto-cols-[4.75rem] grid-flow-col gap-2 overflow-x-auto p-1 lg:grid-cols-2 lg:grid-flow-row">
                      {carouselFixture.slides.map((sample) => (
                        <button key={sample.layout} type="button" aria-pressed={current.layout === sample.layout} onClick={() => update("layout", sample.layout)}
                          className={cn("min-w-0 rounded-lg border p-1 text-center text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring", current.layout === sample.layout ? "border-primary bg-primary/10" : "border-border hover:bg-muted")}>
                          <div aria-hidden inert className="aspect-[4/5] overflow-hidden rounded-sm">
                            <SlideRenderer {...slideProps} slide={sample} platform="instagram" />
                          </div>
                          <span className="block py-1">{LAYOUT_LABEL[sample.layout]}</span>
                        </button>
                      ))}
                    </div>
                  </TabsContent>
                  <TabsContent value="text" className="min-h-0 space-y-3 overflow-y-auto p-3">
                    <PanelSection title="Texto de la diapositiva">
                      <Select value={item ? textField : selectedField.field} onValueChange={(field) => selectElement(field)}>
                        <SelectTrigger aria-label="Bloque de texto" className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {textFields.map(({ field, label }) => <SelectItem key={field} value={field}>{label}</SelectItem>)}
                          {listItems?.map((_, index) => <SelectItem key={index} value={String(index)}>Elemento {index + 1}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      {item ? (
                        <div className="flex gap-2">
                          <Input aria-label="Viñeta o cifra" className="w-20" value={item.emoji} onChange={(event) => updateListEmoji(itemIndex, event.target.value)} />
                          <Button variant="ghost" size="icon" aria-label="Eliminar elemento" onClick={() => { removeListItem(itemIndex); setTextField(""); }}><Trash2 /></Button>
                        </div>
                      ) : null}
                      <Textarea ref={textInput} aria-label={item ? "Texto del elemento" : selectedField.label} rows={3}
                        value={item ? item.text : String(current[selectedField.field] ?? "")}
                        onChange={(event) => item ? updateListItem(itemIndex, event.target.value) : update(selectedField.field, event.target.value)}
                        onFocus={() => selectElement(item ? textField : selectedField.field)} />
                      {selectedText ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-1" role="group" aria-label="Tamaño de letra">
                            <span className="text-xs">Tamaño de letra</span>
                            <div className="flex items-center gap-1">
                              <IconAction label="Achicar letra" disabled={fontSize <= 1} onClick={() => changeFontSize(fontSize - 0.5)}><Minus /></IconAction>
                              <output aria-label="Tamaño de letra en la exportación" className="text-xs tabular-nums">{Math.round(fontSize * 10.8)} px</output>
                              <IconAction label="Agrandar letra" disabled={fontSize >= 100} onClick={() => changeFontSize(fontSize + 0.5)}><Plus /></IconAction>
                            </div>
                          </div>
                          <Select value={textOverride?.fontFamily ?? "template"} onValueChange={(value) => updateTextOverride({ fontFamily: value === "template" ? undefined : value as CarouselFont })}>
                            <SelectTrigger aria-label="Fuente del texto" className="w-full"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="template">Fuente de la plantilla</SelectItem>
                              {Object.entries(fontThemes).map(([id, font]) => <SelectItem key={id} value={id}>{font.label}</SelectItem>)}
                            </SelectContent>
                          </Select>
                          <Button variant="outline" size="sm" disabled={!textOverride?.frame} onClick={() => updateTextOverride({ frame: undefined })}>Restablecer posición</Button>
                        </div>
                      ) : null}
                      {listItems ? <Button variant="ghost" size="sm" onClick={() => { addListItem(); setTextField(String(listItems.length)); }}><Plus /> Añadir elemento</Button> : null}
                    </PanelSection>
                    <details className="space-y-3 rounded-lg border p-2">
                      <summary className="cursor-pointer text-xs">Tamaño e icono</summary>
                      <Select value={current.titleSize ?? "regular"} onValueChange={(value) => update("titleSize", value)}>
                        <SelectTrigger aria-label="Tamaño del título" className="h-9"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="compact">Compacto</SelectItem>
                          <SelectItem value="regular">Regular</SelectItem>
                          <SelectItem value="large">Grande</SelectItem>
                          <SelectItem value="display">Enorme</SelectItem>
                        </SelectContent>
                      </Select>
                      <div role="group" aria-label="Icono de la diapositiva" className="grid grid-cols-8 gap-1">
                        {Object.entries({ "": X, ...SLIDE_ICONS }).map(([name, Icon]) => (
                          <button key={name} type="button" aria-pressed={selectedIcon === name} aria-label={name || "Sin icono"} title={name || "Sin icono"} onClick={() => update("icon", name)}
                            className={cn("grid aspect-square place-items-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring", selectedIcon === name && "bg-accent text-foreground")}><Icon className="size-4" /></button>
                        ))}
                      </div>
                    </details>
                  </TabsContent>
                  <TabsContent value="image" className="min-h-0 space-y-4 overflow-y-auto p-3">
                    <PanelSection title="Imágenes añadidas">
                      {current.addedImages?.length ? (
                        <div className="flex flex-wrap gap-1.5">
                          {current.addedImages.map((image, index) => (
                            <Button key={image.id} size="sm" variant={selectedImage?.id === image.id ? "secondary" : "outline"} aria-pressed={selectedImage?.id === image.id}
                              onClick={() => selectElement(`image:${image.id}`)}>Imagen {index + 1}</Button>
                          ))}
                          {selectedImage ? <Button size="sm" variant="ghost" onClick={() => setSelection(null)}><Plus /> Añadir otra imagen</Button> : null}
                        </div>
                      ) : null}
                      <CarouselImagePanel key={`added:${current.id}:${selectedImage?.id ?? "new"}`} imageUrl={selectedImage?.url} campaignId={campaignId === NONE ? undefined : campaignId}
                        suggestion={current.imagePrompt ?? current.title ?? ""} color={accentColor ?? theme} onApply={applyAddedImage} />
                      {selectedImage ? (
                        <Button variant="outline" size="sm" onClick={() => replaceCurrent({
                          ...current, addedImages: current.addedImages?.map((image) => image.id === selectedImage.id ? { ...image, frame: DEFAULT_IMAGE_FRAME } : image),
                        })}>Restablecer posición</Button>
                      ) : null}
                    </PanelSection>
                    {slideUsesPhoto(current) ? <details className="space-y-2 border-t pt-3">
                      <summary className="cursor-pointer text-sm">Imagen de la plantilla</summary>
                      <CarouselImagePanel key={current.id} imageUrl={current.imageUrl} campaignId={campaignId === NONE ? undefined : campaignId} suggestion={current.imagePrompt ?? current.title ?? ""} color={accentColor ?? theme} onApply={applyImage} />
                    </details> : null}
                  </TabsContent>
                  <TabsContent value="style" className="min-h-0 overflow-y-auto p-3">
                    <PanelSection title="Estilo del carrusel">
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Fondo base</Label>
                        <div role="radiogroup" aria-label="Fondo base" className="grid grid-cols-4 rounded-lg border border-border p-0.5">
                          {([["light", "Claro", "Todos los slides claros"], ["dark", "Oscuro", "Todos los slides oscuros"], ["brand", "Color", "Alterna oscuro con slides del color de marca"], ["neon", "Neón", "Negro con luces de color, titulares finos y cabecera de revista"]] as const).map(([value, label, hint]) => (
                            <button key={value} type="button" role="radio" title={hint} aria-checked={surface === value} onClick={() => setSurface(value)}
                              className={cn("rounded-md px-1 py-1 text-xs font-medium transition-colors", surface === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>{label}</button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Formas</Label>
                        <div role="radiogroup" aria-label="Formas de adorno" className="grid grid-cols-2 rounded-lg border border-border p-0.5">
                          {([[true, "Con"], [false, "Sin"]] as const).map(([value, label]) => (
                            <button key={label} type="button" role="radio" aria-checked={decor === value} onClick={() => setDecor(value)}
                              className={cn("rounded-md px-2 py-1 text-xs font-medium transition-colors", decor === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>{label}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Color</Label>
                      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Color del carrusel">
                        {brandColor ? <Swatch color={brandColor} label={`Color de ${activeBrand?.name ?? "la marca"}`} selected={!customColor && !themeTouched} onClick={() => { setCustomColor(undefined); setThemeTouched(false); }} brand /> : null}
                        {(Object.keys(colorThemes) as CarouselTheme[]).map((key) => (
                          <Swatch key={key} color={colorThemes[key].primary} label={THEME_LABEL[key]} selected={!customColor && (themeTouched || !brandColor) && theme === key} onClick={() => { setTheme(key); setCustomColor(undefined); setThemeTouched(true); }} />
                        ))}
                        <label title="Color personalizado" className={cn("relative flex h-7 w-7 cursor-pointer items-center justify-center overflow-hidden rounded-full focus-within:outline-2 focus-within:outline-ring border border-black/10 transition-transform hover:scale-110", customColor && "ring-2 ring-foreground ring-offset-2 ring-offset-background")} style={{ background: customColor ?? "conic-gradient(from 0deg, #f43f5e, #f59e0b, #84cc16, #06b6d4, #6366f1, #d946ef, #f43f5e)" }}>
                          <span className="sr-only">Color personalizado</span>
                          <input type="color" aria-label="Color personalizado" className="absolute inset-0 cursor-pointer opacity-0" value={customColor ?? "#2f7d40"} onChange={(event) => { setCustomColor(event.target.value); setThemeTouched(true); }} />
                        </label>
                        {customColor ? <code className="ml-1 text-xs text-muted-foreground">{customColor}</code> : null}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Fuente</Label>
                        <Select value={font} onValueChange={(value) => setFont(value as CarouselFont)}>
                          <SelectTrigger aria-label="Fuente" className="h-9"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="poster">Cartel</SelectItem>
                            <SelectItem value="geist">Geist</SelectItem>
                            <SelectItem value="playfair">Playfair</SelectItem>
                            <SelectItem value="space">Space Grotesk</SelectItem>
                            <SelectItem value="sora">Sora</SelectItem>
                            <SelectItem value="mono">Monospace</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-muted-foreground">Fondo</Label>
                        <Select value={background} onValueChange={(value) => setBackground(value as CarouselBackground)}>
                          <SelectTrigger aria-label="Fondo" className="h-9"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="aura">Aura</SelectItem>
                            <SelectItem value="gradient">Gradiente</SelectItem>
                            <SelectItem value="radial">Radial</SelectItem>
                            <SelectItem value="grid">Retícula</SelectItem>
                            <SelectItem value="dots">Puntos</SelectItem>
                            <SelectItem value="lines">Líneas</SelectItem>
                            <SelectItem value="noise">Ruido</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </PanelSection>
                  </TabsContent>
                </Tabs>
              </WorkspacePanel>

              <section aria-label="Lienzo de carrusel" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-muted/40">
                <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-card px-3 py-2 sm:px-4">
                  <p className="min-w-0 truncate text-sm font-medium">{LAYOUT_LABEL[current.layout]} <span className="font-normal text-muted-foreground">· {active + 1}/{slides.length}</span></p>
                  <Select value={platform} onValueChange={(value) => setPlatform(value as CarouselPlatform)}>
                    <SelectTrigger aria-label="Formato de publicación" className="h-8 w-auto shrink-0"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="instagram">Instagram · 4:5</SelectItem><SelectItem value="tiktok">TikTok · 9:16</SelectItem></SelectContent>
                  </Select>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto lg:[container-type:size]">
                  <div className="flex min-h-full justify-center p-4 sm:p-6">
                    <CarouselCanvas key={current.id} slide={current} selected={selectedElement} onSelect={selectElement} onEdit={selectCanvasText}
                      onCommit={replaceCurrent} onDeleteImage={deleteAddedImage} onMeasureFont={setMeasuredFontSize}
                      className={cn("relative my-auto w-full overflow-hidden rounded-sm shadow-lg ring-1 ring-black/10 focus-visible:outline-2 focus-visible:outline-ring", aspect,
                        platform === "tiktok" ? "max-w-[22rem] lg:max-w-[clamp(12rem,calc((100cqh-3rem)*0.5625),24rem)]" : "max-w-[30rem] lg:max-w-[clamp(14rem,calc((100cqh-3rem)*0.8),32rem)]")}>
                      {(slide) => <SlideRenderer {...slideProps} slide={slide} index={active} total={slides.length} />}
                    </CarouselCanvas>
                  </div>
                </div>
                <div className="shrink-0 border-t bg-card px-3 pb-2 sm:px-4">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 py-1.5">
                    <h2 className="text-xs font-medium">Diapositivas</h2>
                    <div className="flex items-center gap-0.5" role="group" aria-label="Acciones de la diapositiva">
                      <IconAction label="Mover antes" onClick={() => move(-1)} disabled={!active}><ArrowLeft /></IconAction>
                      <IconAction label="Mover después" onClick={() => move(1)} disabled={active === slides.length - 1}><ArrowRight /></IconAction>
                      <IconAction label="Duplicar diapositiva" onClick={duplicate} disabled={slides.length >= 20}><Copy /></IconAction>
                      <IconAction label="Eliminar diapositiva" onClick={remove} disabled={slides.length < 2} danger><Trash2 /></IconAction>
                      <IconAction label="Añadir diapositiva" onClick={create} disabled={slides.length >= 20}><Plus /></IconAction>
                    </div>
                  </div>
                  <div className="relative flex items-start gap-2 overflow-x-auto p-1.5" role="group" aria-label="Miniaturas de diapositivas">
                    {slides.map((slide, index) => (
                      <button key={slide.id} ref={active === index ? activeThumbnail : undefined} type="button" aria-current={active === index ? "true" : undefined}
                        aria-label={`Diapositiva ${index + 1}, ${LAYOUT_LABEL[slide.layout]}`} onClick={() => { setActive(index); setTextField(""); setSelection(null); }}
                        className={cn("shrink-0 rounded-md border p-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring", active === index ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted")}>
                        <div aria-hidden inert className={cn("h-14 overflow-hidden rounded-sm", aspect)}>
                          <SlideRenderer {...slideProps} slide={slide} index={index} total={slides.length} />
                        </div>
                        <span className="block pt-0.5">{index + 1}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </SlideLookContext.Provider>
          <CarouselExportSheet {...previewProps} />
        </main>
      </div>
    </div>
  );
}
