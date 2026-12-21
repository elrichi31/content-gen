import type { CarouselElementFrame } from "@content-gen/domain/carousel";
import type { CSSProperties } from "react";
import type { Slide } from "./slide-types";

export const DEFAULT_IMAGE_FRAME: CarouselElementFrame = { x: 30, y: 30, width: 40, height: 32 };
export const LIST_LAYOUTS = new Set(["list", "timeline", "statGrid"]);
const FIELDS: Record<Slide["layout"], [primary: string, primaryLabel: string, secondary?: string, secondaryLabel?: string]> = {
  cover: ["title", "Título", "subtitle", "Subtítulo"],
  content: ["title", "Título", "content", "Texto"],
  list: ["title", "Título"],
  bigNumber: ["bigNumber", "Cifra", "bigNumberLabel", "Qué significa"],
  quote: ["quote", "Cita", "quoteAuthor", "Autor"],
  split: ["title", "Título", "content", "Texto"],
  imageOverlay: ["title", "Título", "subtitle", "Subtítulo"],
  timeline: ["title", "Título"],
  statGrid: ["title", "Título"],
  cta: ["ctaText", "Llamado a la acción", "ctaSubtext", "Texto de apoyo"],
};

export function slideTextFields(slide: Slide) {
  const [primary, primaryLabel, secondary, secondaryLabel] = FIELDS[slide.layout] ?? FIELDS.content;
  const fields = [{ field: primary, label: primaryLabel }];
  if (secondary && secondaryLabel) fields.push({ field: slide.layout === "imageOverlay" && slide.content ? "content" : secondary, label: secondaryLabel });
  return fields;
}

export function hasSlideText(slide: Slide, element: string) {
  if (/^(0|[1-9]\d*)$/.test(element)) return LIST_LAYOUTS.has(slide.layout) && Boolean(slide.listItems?.[Number(element)]);
  if (slide.layout === "imageOverlay" && slide.layoutVariant === "full") return false;
  return slideTextFields(slide).some(({ field }) => field === element && typeof slide[field] === "string" && slide[field] !== "");
}

type TextOverride = NonNullable<Slide["textOverrides"]>[string];
export function withTextOverride(slide: Slide, element: string, patch: Partial<TextOverride>) {
  const overrides = { ...slide.textOverrides };
  const next = { ...overrides[element], ...patch };
  if (next.frame || next.fontFamily || next.fontSize) overrides[element] = next;
  else delete overrides[element];
  return { ...slide, textOverrides: Object.keys(overrides).length ? overrides : undefined };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function changeFrame(frame: CarouselElementFrame, dx: number, dy: number, handle?: "nw" | "se"): CarouselElementFrame {
  const { x, y, width, height } = frame;
  if (handle === "se") return { ...frame, width: clamp(width + dx, 2, 100 - x), height: clamp(height + dy, 2, 100 - y) };
  if (handle === "nw") {
    const left = clamp(x + dx, 0, x + width - 2);
    const top = clamp(y + dy, 0, y + height - 2);
    return { ...frame, x: left, y: top, width: x + width - left, height: y + height - top };
  }
  return { ...frame, x: clamp(x + dx, 0, 100 - width), y: clamp(y + dy, 0, 100 - height) };
}

export function alignFrame(frame: CarouselElementFrame, alignment: "izquierda" | "centro" | "derecha" | "arriba" | "medio" | "abajo"): CarouselElementFrame {
  const position = alignment === "izquierda" ? { x: 0 } : alignment === "centro" ? { x: (100 - frame.width) / 2 } : alignment === "derecha" ? { x: 100 - frame.width }
    : alignment === "arriba" ? { y: 0 } : alignment === "medio" ? { y: (100 - frame.height) / 2 } : { y: 100 - frame.height };
  return { ...frame, ...position };
}

export function changeGroupFrames(frames: Record<string, CarouselElementFrame>, dx: number, dy: number) {
  const values = Object.values(frames);
  if (!values.length) return {};
  const x = clamp(dx, -Math.min(...values.map(frame => frame.x)), Math.min(...values.map(frame => 100 - frame.x - frame.width)));
  const y = clamp(dy, -Math.min(...values.map(frame => frame.y)), Math.min(...values.map(frame => 100 - frame.y - frame.height)));
  return Object.fromEntries(Object.entries(frames).map(([element, frame]) => [element, changeFrame(frame, x, y)]));
}

export function frameStyle({ x, y, width, height, rotation }: CarouselElementFrame): CSSProperties {
  return { position: "absolute", left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%`, ...(rotation ? { transform: `rotate(${rotation}deg)` } : {}) };
}

export function elementFrame(slide: Slide, element: string) {
  return element.startsWith("image:")
    ? slide.addedImages?.find(({ id }) => id === element.slice(6))?.frame
    : slide.textOverrides?.[element]?.frame;
}

export function withElementFrame(slide: Slide, element: string, frame: CarouselElementFrame): Slide {
  const previous = elementFrame(slide, element);
  if (previous && previous.x === frame.x && previous.y === frame.y && previous.width === frame.width && previous.height === frame.height && (previous.rotation ?? 0) === (frame.rotation ?? 0)) return slide;
  if (element.startsWith("image:")) {
    return { ...slide, addedImages: slide.addedImages?.map((image) => image.id === element.slice(6) ? { ...image, frame } : image) };
  }
  return withTextOverride(slide, element, { frame });
}
