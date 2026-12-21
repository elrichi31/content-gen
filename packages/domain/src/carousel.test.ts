import assert from "node:assert/strict";
import { carouselDocumentSchema, convertLegacyCarousel } from "./carousel.ts";

const layouts = ["cover", "content", "list", "bigNumber", "quote", "split", "imageOverlay", "timeline", "statGrid", "cta"] as const;
const legacy = { id: "legacy-1", topic: "Seguridad", platform: "instagram" as const, caption: { text: "Texto", hashtags: ["#seguridad"] }, formData: { topic: "Seguridad", audience: "Developers", tone: "Educational", slideCount: 10, visualStyle: "Modern", withImages: true, imageSource: "unsplash" as const }, slides: layouts.map((layout, index) => ({ id: `slide-${index}`, layout, title: "Título", subtitle: "Subtítulo", content: "Contenido", emoji: "✨", listItems: [{ emoji: "•", text: "Punto" }], bigNumber: "95%", bigNumberLabel: "Métrica", quote: "Cita", quoteAuthor: "Autor", ctaText: "Actúa", ctaSubtext: "Ahora", imageUrl: "https://example.com/image.png", imagePosition: "background" as const, imagePrompt: "Prompt", imageSource: "unsplash" as const, layoutVariant: "v1", backgroundColor: "bg-card", textColor: "text-foreground", accentColor: "text-primary", bgStyleOverride: "grid", titleSize: "display" as const, preservedField: index })), preservedTopLevel: "legacy" };
const converted = convertLegacyCarousel(legacy);
assert.deepEqual(converted.slides, legacy.slides, "las slides legacy se conservan sin pérdida");
assert.equal(converted.preservedTopLevel, "legacy", "los campos adicionales se conservan");
assert.equal(carouselDocumentSchema.safeParse({ ...converted, slides: [converted.slides[0], converted.slides[0]] }).success, false, "IDs duplicados deben fallar");
const frame = { x: 10, y: 20, width: 60, height: 30 };
const edited = {
  ...converted.slides[0],
  textOverrides: { title: { frame, fontSize: 15, fontFamily: "playfair" } },
  addedImages: [{ id: "da453d69-43d5-4df6-bd86-74bdaac393cc", url: "/api/assets/example", source: "upload", frame }],
};
assert.deepEqual(carouselDocumentSchema.parse({ ...converted, slides: [edited] }).slides[0], edited);
assert.equal(carouselDocumentSchema.safeParse({ ...converted, slides: [{ ...edited, textOverrides: { title: { frame: { ...frame, x: 70 } } } }] }).success, false);
assert.equal(carouselDocumentSchema.parse({ ...converted, slides: [{ ...edited, textOverrides: { title: { frame: { ...frame, rotation: 45 } } } }] }).slides[0].textOverrides?.title.frame?.rotation, 45);
assert.equal(carouselDocumentSchema.safeParse({ ...converted, slides: [{ ...edited, textOverrides: { title: { frame: { ...frame, rotation: 361 } } } }] }).success, false);
console.log("CarouselDocument: fixture legacy de 10 layouts convertido sin pérdida.");
