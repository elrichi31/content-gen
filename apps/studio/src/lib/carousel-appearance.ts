import type { BrandSettings } from "./slide-types";
import { colorThemes, type BgStyleId, type ColorThemeId, type FontThemeId } from "./themes";

export type CarouselStyle = {
  theme: ColorThemeId; themeTouched: boolean; customColor?: string; font: FontThemeId; background: BgStyleId;
  surface: "light" | "dark" | "brand" | "neon"; decor: boolean; brandKitId?: string;
};
export const DEFAULT_CAROUSEL_STYLE: CarouselStyle = { theme: "green", themeTouched: false, font: "poster", background: "aura", surface: "light", decor: true };

export function carouselAccent(style: CarouselStyle, brandColor?: string) {
  return style.customColor ?? (brandColor && !style.themeTouched ? brandColor : undefined);
}

export function carouselBrandSettings(brand?: { name: string; primaryColor: string; logoAssetId?: string | null }): BrandSettings | null {
  return brand ? { name: brand.name, logoUrl: brand.logoAssetId ? `/api/assets/${brand.logoAssetId}` : null, colors: [brand.primaryColor] } : null;
}

export function carouselPrimary(theme: ColorThemeId, accentColor?: string) {
  return accentColor ?? colorThemes[theme]?.primary ?? colorThemes.green.primary;
}

// El grano Aura puede volverse negro en una captura del navegador.
export function dropCarouselExportGrain(node: Node) {
  if (node instanceof HTMLElement && node.style.backgroundImage.includes("feTurbulence")) {
    node.style.backgroundImage = node.style.backgroundImage.replace(/^url\(".*?"\),\s*/, "");
    node.style.backgroundSize = "100% 100%";
  }
}
