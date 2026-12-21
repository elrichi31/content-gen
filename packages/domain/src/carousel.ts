import { z } from "zod";
export { z as carouselZod } from "zod";

const schemaVersion = z.literal(1);
const layout = z.enum(["cover", "content", "list", "bigNumber", "quote", "split", "imageOverlay", "timeline", "statGrid", "cta"]);

// Coordenadas relativas al ancho y alto de la diapositiva, en porcentajes.
const percent = z.number().min(0).max(100);
export const carouselElementFrameSchema = z.object({ x: percent, y: percent, width: percent.min(2), height: percent.min(2), rotation: z.number().min(-360).max(360).optional() }).refine(
  ({ x, y, width, height }) => x + width <= 100.000001 && y + height <= 100.000001,
  "El marco debe quedar dentro de la diapositiva: x + width e y + height no pueden superar 100.",
);
export const carouselTextKeys = ["title", "subtitle", "content", "bigNumber", "bigNumberLabel", "quote", "quoteAuthor", "ctaText", "ctaSubtext"] as const;
export const carouselTextKeySchema = z.string().regex(new RegExp(`^(?:${carouselTextKeys.join("|")}|\\d+)$`), "Usa un campo de texto del layout o un índice de lista desde 0.");
export const carouselTextOverrideSchema = z.object({
  frame: carouselElementFrameSchema.optional(),
  fontSize: z.number().min(1).max(100).optional(), // cqw: porcentaje del ancho de la diapositiva
  fontFamily: z.enum(["poster", "geist", "playfair", "space", "sora", "mono"]).optional(),
});
export const carouselAddedImageSchema = z.object({
  id: z.string().uuid(),
  url: z.string().min(1),
  source: z.enum(["unsplash", "dalle", "upload", "illustration"]),
  frame: carouselElementFrameSchema,
});

export const carouselSlideSchema = z.object({
  id: z.string().min(1), layout, title: z.string().optional(), subtitle: z.string().optional(), content: z.string().optional(), emoji: z.string().optional(), icon: z.string().optional(),
  listItems: z.array(z.object({ emoji: z.string(), text: z.string() })).optional(), bigNumber: z.string().optional(), bigNumberLabel: z.string().optional(), quote: z.string().optional(), quoteAuthor: z.string().optional(), ctaText: z.string().optional(), ctaSubtext: z.string().optional(),
  imageUrl: z.string().optional(), imagePosition: z.enum(["left", "right", "background"]).optional(), imagePrompt: z.string().optional(), imageSource: z.enum(["unsplash", "dalle", "upload", "illustration"]).optional(), layoutVariant: z.string().optional(),
  backgroundColor: z.string().min(1), textColor: z.string().min(1), accentColor: z.string().optional(), bgStyleOverride: z.string().optional(), titleSize: z.enum(["compact", "regular", "large", "display"]).optional(),
  textOverrides: z.record(carouselTextKeySchema, carouselTextOverrideSchema).optional(),
  addedImages: z.array(carouselAddedImageSchema).superRefine((images, context) => {
    if (new Set(images.map(({ id }) => id)).size !== images.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Los IDs de las imágenes añadidas deben ser únicos." });
  }).optional(),
}).passthrough();

const caption = z.object({ text: z.string(), hashtags: z.array(z.string()) });
const generation = z.object({ topic: z.string(), audience: z.string(), tone: z.string(), slideCount: z.number().int().positive(), visualStyle: z.string(), withImages: z.boolean(), imageSource: z.enum(["unsplash", "dalle", "upload", "illustration"]) });

export const carouselDocumentSchema = z.object({
  schemaVersion, topic: z.string().min(1), slides: z.array(carouselSlideSchema).min(1).max(20).superRefine((slides, context) => { if (new Set(slides.map((slide) => slide.id)).size !== slides.length) context.addIssue({ code: z.ZodIssueCode.custom, message: "Los IDs de slide deben ser únicos." }); }),
  caption: caption.default({ text: "", hashtags: [] }), platform: z.enum(["instagram", "tiktok"]).default("instagram"), generation: generation.optional(),
}).passthrough();

export const legacyCarouselSchema = z.object({ id: z.string().min(1).optional(), topic: z.string().min(1), slides: z.array(carouselSlideSchema).min(1), caption: caption.optional(), platform: z.enum(["instagram", "tiktok"]).optional(), formData: generation.optional() }).passthrough();

export function convertLegacyCarousel(value: unknown) {
  const legacy = legacyCarouselSchema.parse(value);
  return carouselDocumentSchema.parse({ ...legacy, schemaVersion: 1, caption: legacy.caption ?? { text: "", hashtags: [] }, platform: legacy.platform ?? "instagram", generation: legacy.formData });
}

export type CarouselDocument = z.infer<typeof carouselDocumentSchema>;
export type CarouselElementFrame = z.infer<typeof carouselElementFrameSchema>;
