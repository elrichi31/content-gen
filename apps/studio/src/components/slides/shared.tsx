"use client"

import { createContext, Fragment, useContext, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { frameStyle } from "@/lib/carousel-elements"
import { ImageIcon } from "lucide-react"
import { SLIDE_ICONS } from "./icons"
import { EditableText, shrinkToFit } from "@/components/editable-text"
import { fitSize } from "@/components/ads/ad-style"
import { alpha, onColor, readableOn } from "@/lib/color"
import type { BrandSettings, Slide } from "@/lib/slide-types"
import type { BgStyleId, FontThemeId } from "@/lib/themes"
import { buildBgStyle, buildMeshStyle, fontThemes } from "@/lib/themes"
import { Decor } from "./decor"

/*
 * Lenguaje de los slides: superficies planas que alternan tinta y color de marca, titulares de cartel
 * y tamaños en `cqw` (1% del ancho del slide), así el mismo diseño escala en la vista previa, en el
 * selector de variantes y en una exportación a cualquier tamaño.
 */

export { alpha, onColor }

export type BgBuilder = typeof buildBgStyle

export type LayoutProps = {
  slide: Slide
  primary: string
  bgStyle: BgStyleId
  bgBuilder: BgBuilder
  fontTheme: FontThemeId
  brand?: BrandSettings | null
  /** Formato 3:5 (TikTok): la app tapa el pie y el lateral, así que el contenido sube. */
  tall?: boolean
  /** Toca un slide de color de marca: rompe las rachas de tinta a lo largo del carrusel. */
  alt?: boolean
  /**
   * Fondo de los slides. `light` (papel) y `dark` (tinta) valen para todos: el color de marca queda en
   * acentos, resaltados y formas. `brand` alterna tinta con slides enteros del color de marca.
   */
  surface?: Surface
  /** Formas de adorno en los bordes. */
  decor?: boolean
  /** Posición del slide: elige la composición de formas, para que no se repita al deslizar. */
  seed?: number
  editable?: boolean
  onUpdateField?: (field: keyof Slide, value: string) => void
  onUpdateListItem?: (index: number, text: string) => void
}

export const INK = "#0f0f0e"
export const PAPER = "#f4f2ec"

export type Tone = "ink" | "primary"
export type Surface = "light" | "dark" | "brand" | "neon"

/** Con fondo claro u oscuro, ningún slide se pinta entero del color de marca: todos siguen ese fondo. */
const effectiveTone = (p: LayoutProps, tone: Tone): Tone => (p.surface === "brand" ? tone : "ink")

/** Layouts sin tono propio: siguen el ritmo del carrusel (tinta, tinta, color…). */
export const flexTone = (p: LayoutProps): Tone => (p.alt ? "primary" : "ink")

/**
 * Colores de una superficie. `flip` es el par de contraste para bloques y botones sobre ella, y
 * `text` el color de marca apto para texto pequeño: el verde de un tema da 4.1:1 sobre tinta, así
 * que el texto se aclara hasta 4.5:1 mientras que bloques y filetes conservan el color puro.
 * `vars` alimenta el énfasis: sobre tinta se colorea la palabra; sobre color, va en un bloque.
 */
export function palette(p: LayoutProps, requested: Tone) {
  const tone = effectiveTone(p, requested)
  const onPrimary = onColor(p.primary)
  if (tone === "primary") {
    const flip = { bg: onPrimary, fg: p.primary }
    return { fg: onPrimary, muted: alpha(onPrimary, 0.76), rule: alpha(onPrimary, 0.3), panel: alpha(onPrimary, 0.1), accent: onPrimary, text: onPrimary, flip, vars: { "--em-fg": flip.fg, "--em-bg": flip.bg } as CSSProperties, style: { ...p.bgBuilder(onPrimary, p.bgStyle, 0, 0), backgroundColor: p.primary } as CSSProperties }
  }
  // Énfasis: la palabra marcada va en un bloque del color de marca, como un subrayado de rotulador.
  const vars = { "--em-fg": onPrimary, "--em-bg": p.primary } as CSSProperties
  if (p.surface === "light") {
    const text = readableOn(p.primary, PAPER)
    // Sobre papel no van los patrones oscuros: solo una luz suave del color de marca en la esquina.
    const glow = `radial-gradient(120% 80% at 92% 0%, color-mix(in srgb, ${p.primary} 16%, transparent) 0%, transparent 62%)`
    return { fg: INK, muted: alpha(INK, 0.72), rule: alpha(INK, 0.16), panel: alpha(INK, 0.06), accent: p.primary, text, flip: { bg: p.primary, fg: onPrimary }, vars, style: { backgroundColor: PAPER, backgroundImage: glow } as CSSProperties }
  }
  const text = readableOn(p.primary, INK)
  // Neón: el fondo son sus luces (no el patrón elegido) y el énfasis es peso, no un bloque de color.
  const neon = p.surface === "neon"
  return { fg: PAPER, muted: alpha(PAPER, 0.7), rule: alpha(PAPER, 0.22), panel: alpha(PAPER, 0.07), accent: p.primary, text, flip: { bg: p.primary, fg: onPrimary }, vars: neon ? { "--em-fg": "inherit", "--em-bg": "transparent", "--em-weight": 800 } as CSSProperties : vars, style: (neon ? buildMeshStyle(p.primary) : { ...p.bgBuilder(p.primary, p.bgStyle, 9, 0), backgroundColor: INK }) as CSSProperties }
}

/** Titular de cartel (condensado, mayúsculas). En neón el titular va fino y en caja baja con cualquier fuente. */
const isPoster = (p: LayoutProps) => p.fontTheme === "poster" && p.surface !== "neon"

/** Lienzo de un slide: la superficie, con el margen que deja sitio a la marca y a la flecha de deslizar. */
export function Slab({ p, tone, children, style, fit }: { p: LayoutProps; tone: Tone; children: ReactNode; style?: CSSProperties; fit?: boolean }) {
  const c = palette(p, tone)
  const effective = effectiveTone(p, tone)
  // Sin formas donde hay foto: la foto ya es el adorno, y encima de ella las formas estorban.
  const plain = !p.slide.imageUrl && p.slide.layout !== "imageOverlay" && p.slide.layout !== "split"
  const neon = p.surface === "neon"
  // En neón las luces del fondo ya son el adorno, y el margen de arriba lo ocupa la cabecera.
  const decor = p.decor && plain && !neon
  // Sin elegir (undefined), la portada neón lleva su asterisco; «sin icono» se guarda como "".
  const Icon = SLIDE_ICONS[p.slide.icon ?? (neon && p.slide.layout === "cover" ? "asterisk" : "")]
  const colors = effective === "primary"
    ? { solid: alpha(c.fg, 0.22), line: alpha(c.fg, 0.22), soft: alpha(c.fg, 0.08) }
    : { solid: `color-mix(in srgb, ${p.primary} 45%, transparent)`, line: alpha(c.fg, 0.16), soft: `color-mix(in srgb, ${p.primary} ${p.surface === "light" ? 14 : 18}%, transparent)` }
  return (
    // `isolation` hace que las formas (z-index -1) queden sobre el fondo y bajo el texto.
    <div style={{ ...c.style, ...c.vars, color: c.fg, position: "relative", isolation: "isolate", display: "flex", flexDirection: "column", height: "100%", overflow: "hidden", padding: p.tall ? "14cqw 12cqw 34cqw 8cqw" : "8cqw 8cqw 13cqw", ...style }}>
      {decor ? <Decor seed={p.seed ?? 0} colors={colors} /> : null}
      {neon && plain ? (
        // Cabecera de revista en el margen superior: la marca y el número de slide. No tapa el contenido.
        <div style={{ position: "absolute", top: p.tall ? "9cqw" : "4.2cqw", left: "8cqw", right: p.tall ? "12cqw" : "8cqw", display: "flex", justifyContent: "space-between", fontSize: "2.6cqw", fontWeight: 500, letterSpacing: "0.1em", textTransform: "uppercase", ...tabular }}>
          <span>{p.brand?.name}</span>
          {p.seed !== undefined ? <span>{String(p.seed + 1).padStart(2, "0")}</span> : null}
        </div>
      ) : null}
      {/* TikTok tapa el lateral derecho con sus botones: ahí el texto vertical no se vería. */}
      {neon && plain && !p.tall && p.brand?.name ? (
        <div style={{ position: "absolute", top: "50%", right: "2.7cqw", transform: "translateY(-50%)", maxHeight: "50%", overflow: "hidden", writingMode: "vertical-rl", whiteSpace: "nowrap", fontSize: "2.6cqw", fontWeight: 500, letterSpacing: "0.16em", textTransform: "uppercase" }}>{p.brand.name}</div>
      ) : null}
      {Icon ? <Icon aria-hidden strokeWidth={1.5} style={{ position: "absolute", top: p.tall ? "17cqw" : "11cqw", right: p.tall ? "12cqw" : "8cqw", width: "10cqw", height: "10cqw" }} /> : null}
      {fit ? <FitBox gap={style?.gap}>{children}</FitBox> : children}
    </div>
  )
}

/**
 * Encoge el contenido lo justo para que quepa. `density` adivina por el texto, pero un titular de dos
 * líneas o una fuente más ancha lo dejan corto y el slide se corta arriba y abajo. Aquí se mide de verdad:
 * si el contenido es más alto que el hueco, se aplica el mayor `zoom` con el que cabe.
 */
function FitBox({ gap, children }: { gap?: CSSProperties["gap"]; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = outer.current, content = inner.current
    if (!box || !content) return
    const measure = () => {
      const have = box.clientHeight
      const fits = (zoom: number) => { content.style.zoom = String(zoom); return content.getBoundingClientRect().height <= have }
      if (!have || fits(1)) return
      // Al encoger, el texto se reparte en menos líneas y ocupa menos de lo proporcional: se busca el
      // mayor zoom que cabe en vez de dividir alto entre alto, que se quedaba corto.
      let low = 0.5, high = 1
      for (let step = 0; step < 7; step++) { const mid = (low + high) / 2; if (fits(mid)) low = mid; else high = mid }
      content.style.zoom = String(low)
    }
    measure()
    // Las fuentes web llegan después del primer pintado y cambian el alto del texto.
    void document.fonts?.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  })
  return (
    <div ref={outer} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
      <div ref={inner} style={{ display: "flex", flexDirection: "column", gap }}>{children}</div>
    </div>
  )
}

const TITLE_SCALE = { compact: 0.8, regular: 1, large: 1.12, display: 1.25 } as const

/** Tamaño del titular en cqw: el más grande que cabe en `w` × `h`, limitado por el `titleSize` que puso la IA. */
export function fitTitle(p: LayoutProps, text: string | undefined, { w = 84, h, max, min }: { w?: number; h: number; max: number; min?: number }) {
  const poster = isPoster(p)
  return fitSize((text ?? "").replace(/\*/g, ""), w, h, { max: max * TITLE_SCALE[p.slide.titleSize ?? "regular"], min: min ?? max * 0.4, charWidth: poster ? 0.5 : 0.62, leading: poster ? 0.92 : 1.06 })
}

/**
 * Titular: en la fuente «Cartel» va condensado y en mayúsculas; en las demás conserva su carácter.
 * El tracking depende del tamaño —más cerrado cuanto más grande, un poco abierto en lo pequeño—
 * y el interlineado se abre en los titulares chicos, donde la caja apretada de un grande se ve rota.
 */
export function titleStyle(p: LayoutProps, size: number): CSSProperties {
  const poster = isPoster(p)
  const tracking = size >= 14 ? "-0.02em" : size >= 8 ? "-0.01em" : "0.01em"
  return { margin: 0, fontSize: `${size}cqw`, fontWeight: poster ? 900 : p.surface === "neon" ? 300 : 800, lineHeight: poster ? (size >= 8 ? 0.92 : 0.98) : 1.08, letterSpacing: poster ? tracking : "-0.02em", textTransform: poster ? "uppercase" : "none", fontStretch: poster ? "62%" : undefined, fontVariationSettings: poster ? "'wdth' 62" : undefined, textWrap: "balance" }
}

/** Texto de lectura sobre tinta: interlineado y tracking un poco más abiertos, porque la luz sobre oscuro se ve más apretada. */
export const bodyStyle = (size: number, weight = 500): CSSProperties => ({ margin: 0, fontSize: `${size}cqw`, fontWeight: weight, lineHeight: 1.4, letterSpacing: "0.005em", textWrap: "pretty" })

/** Cifras que se alinean: en estadísticas y numeración, «1» no debe ocupar menos que «8». */
export const tabular: CSSProperties = { fontVariantNumeric: "tabular-nums" }

export const clamp = (lines: number): CSSProperties => ({ display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" })

/** Letras con tilde o diéresis que suben por encima de la mayúscula: en mayúsculas, todas; si no, solo las mayúsculas. */
const TALL_ACCENT = { caps: /[À-ÖØ-Ýà-öø-ý]/, mixed: /[À-ÖØ-Ý]/ }

/**
 * Con interlineado apretado, la tilde de una mayúscula (Í, Ñ, Ü) se mete en la línea de arriba y
 * choca con su resaltado. Delante de cada palabra con tilde va un puntal invisible que sube la línea
 * solo por arriba y solo en esa línea: las líneas sin tildes quedan igual.
 */
function AccentRoom({ text, caps }: { text: string; caps: boolean }) {
  const tall = caps ? TALL_ACCENT.caps : TALL_ACCENT.mixed
  if (!tall.test(text)) return text
  return <>{text.split(/(\s+)/).map((word, i) => tall.test(word)
    ? <span key={i} style={{ whiteSpace: "nowrap" }}><span aria-hidden style={{ display: "inline-block", width: 0, height: "1.02em" }} />{word}</span>
    : word)}</>
}

/** Énfasis opt-in: lo que va entre *asteriscos* se resalta; nada se resalta por su cuenta. `accents` deja sitio a las tildes (ver AccentRoom). */
export function Marked({ text, accents }: { text: string; accents?: "caps" | "mixed" }) {
  const parts = text.split(/\*([^*\n]+)\*/)
  const body = (part: string) => accents ? <AccentRoom text={part} caps={accents === "caps"} /> : part
  return <>{parts.map((part, i) => i % 2 ? <mark key={i} style={{ background: "var(--em-bg, transparent)", color: "var(--em-fg, inherit)", fontWeight: "var(--em-weight, inherit)", padding: "0 0.14em", margin: "0 0.08em", borderRadius: "0.1em", boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" }}>{body(part)}</mark> : <Fragment key={i}>{body(part)}</Fragment>)}</>
}

/** Solo los textos de interlineado apretado (titulares) necesitan sitio extra para las tildes. */
function accentsFor(style?: CSSProperties) {
  const lh = style?.lineHeight
  if (typeof lh !== "number" || lh >= 1.2) return undefined
  return style?.textTransform === "uppercase" ? "caps" : "mixed"
}

type TextField = "title" | "subtitle" | "content" | "quote" | "quoteAuthor" | "ctaText" | "ctaSubtext" | "bigNumber" | "bigNumberLabel"

export const SlideTextSelectionContext = createContext<((field: TextField | number, focus: boolean) => void) | null>(null)
export const SlideImageSelectionContext = createContext<((id: string) => void) | null>(null)
export const SlideLayerContext = createContext<HTMLElement | null>(null)

function textSelection(select: ((field: TextField | number, focus: boolean) => void) | null, field: TextField | number, text: string) {
  if (!select) return
  return <button type="button" data-element-select={field} aria-label={`Editar ${text.replaceAll("*", "") || "texto"}`} onClick={(event) => select(field, event.detail === 0)} onDoubleClick={() => select(field, true)}
    className="pointer-events-auto absolute inset-0 w-full touch-none cursor-move rounded-sm -outline-offset-2 hover:outline-2 hover:outline-current focus-visible:outline-2 focus-visible:outline-current" />
}

/**
 * Texto de un campo del slide: editable en el editor (con sus asteriscos a la vista), estático en la
 * vista previa. `lines` recorta el cuerpo; un titular nunca se recorta: si no cabe, se encoge.
 */
export function Txt({ p, field, as: Tag = "p", style, lines, multiline }: { p: LayoutProps; field: TextField; as?: "h1" | "h2" | "p" | "span"; style?: CSSProperties; lines?: number; multiline?: boolean }) {
  const text = p.slide[field]
  if (typeof text !== "string" || !text) return null
  const s = lines ? { ...style, ...clamp(lines) } : style
  if (p.editable && p.onUpdateField) return <EditableText value={text} field={field} onUpdate={p.onUpdateField} style={s} multiline={multiline} />
  return <TextBlock as={Tag} slide={p.slide} field={field} style={s} text={text} shrink={Boolean(lines)} />
}

function TextBlock({ as: Tag, slide, field, style, text, shrink, plain }: {
  as: "h1" | "h2" | "p" | "span"; slide: Slide; field: TextField | number; style?: CSSProperties; text: string; shrink?: boolean; plain?: boolean
}) {
  const select = useContext(SlideTextSelectionContext)
  const layer = useContext(SlideLayerContext)
  const original = useRef<HTMLElement>(null)
  const placed = useRef<HTMLElement>(null)
  const override = slide.textOverrides?.[String(field)]
  const frame = override?.frame
  const detached = Boolean(frame && layer)
  const typography: CSSProperties = {
    ...style,
    ...(override?.fontSize ? { fontSize: `${override.fontSize}cqw` } : null),
    ...(override?.fontFamily ? { fontFamily: fontThemes[override.fontFamily].family, fontStretch: "normal", fontVariationSettings: "normal" } : null),
  }
  const body = plain ? text : <Marked text={text} accents={accentsFor(style)} />
  const selection = textSelection(select, field, text)

  useLayoutEffect(() => {
    const el = original.current
    if (!el) return
    if (shrink && (detached || !override?.fontSize)) {
      const measure = () => shrinkToFit(el, detached ? style?.fontSize : typography.fontSize)
      measure()
      void document.fonts?.ready.then(measure)
    }
    if (placed.current) {
      const inherited = getComputedStyle(el)
      for (const name of ["--em-fg", "--em-bg", "--em-weight", "text-align", "color"]) {
        placed.current.style.setProperty(name, inherited.getPropertyValue(name))
      }
    }
  })
  return (
    <>
      <Tag ref={original as never} aria-hidden={detached || undefined} data-slide-element={!detached && (select || override) ? field : undefined}
        style={detached ? { ...style, visibility: "hidden" } : override ? typography : style} className={selection && !detached ? "relative" : undefined}>
        {body}{!detached ? selection : null}
      </Tag>
      {frame && layer ? createPortal(
        <Tag ref={placed as never} data-slide-element={field}
          style={{ ...typography, ...frameStyle(frame), display: "block", WebkitLineClamp: "unset", margin: 0, maxWidth: "none", overflow: "hidden", zIndex: 2 }}>
          {body}{selection}
        </Tag>, layer,
      ) : null}
    </>
  )
}

/** Texto de un elemento de lista: la edición cambia solo el texto, no el emoji o el valor. */
export function ItemText({ p, index, text, style }: { p: LayoutProps; index: number; text: string; style?: CSSProperties }) {
  if (p.editable && p.onUpdateListItem) return <EditableText value={text} field="listItems" onUpdate={(_, value) => p.onUpdateListItem?.(index, value)} style={style} />
  return <TextBlock as="p" slide={p.slide} field={index} style={{ margin: 0, ...style }} text={text} plain />
}

/**
 * Cuánto se aprieta un slide de elementos (lista, pasos, datos) según el texto que trae. Cuenta los
 * caracteres, no solo los elementos: cinco puntos largos desbordaban el slide aunque cinco cortos cupieran.
 * `scale` multiplica los tamaños de cuerpo; `dense` quita adornos y achica el titular para ganar alto.
 */
export function density(items: { text: string }[]) {
  const chars = items.reduce((total, item) => total + item.text.length, 0)
  // Solo un punto de partida: el ajuste exacto lo hace FitBox midiendo. Si esto encoge de más, se suma al zoom y la letra queda chica.
  const scale = chars > 240 || items.length > 4 ? 0.88 : 1
  const dense = scale < 0.85
  return { scale, dense, rowPad: dense ? "2.2cqw" : "3cqw", gap: dense ? "3.5cqw" : "5cqw", title: dense ? { h: 18, max: 9.5 } : { h: 26, max: 13 } }
}

/** Barra corta de acento que abre un titular. */
export const Rule = ({ color, width = 12 }: { color: string; width?: number }) => <div style={{ width: `${width}cqw`, height: "1.5cqw", background: color, flexShrink: 0 }} />

/** Estilo de etiqueta pequeña en mayúsculas, como las de un cartel. */
export const tagStyle = (bg: string, fg: string): CSSProperties => ({ alignSelf: "flex-start", margin: 0, background: bg, color: fg, fontSize: "3.7cqw", fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase", padding: "1.3cqw 2.8cqw", borderRadius: "0.8cqw" })

/** Foto a sangre. Sin imagen deja un hueco liso con un icono, sin texto que pueda acabar en el entregable. */
export function Photo({ src, style, illustration }: { src?: string; style?: CSSProperties; illustration?: boolean }) {
  if (src && illustration) return <img src={src} alt="" style={{ display: "block", width: "100%", height: "100%", objectFit: "contain", padding: "6cqw", boxSizing: "border-box", ...style }} />
  if (src) return <img src={src} alt="" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", ...style }} />
  return <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: alpha(PAPER, 0.06), ...style }}><ImagePlaceholder large /></div>
}

export function ImagePlaceholder({ large = false }: { large?: boolean }) {
  return <ImageIcon aria-hidden className={large ? "h-10 w-10 opacity-30" : "h-8 w-8 opacity-30"} />
}
