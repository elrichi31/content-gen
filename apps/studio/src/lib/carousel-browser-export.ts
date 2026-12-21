import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Browser, computeExecutablePath, detectBrowserPlatform } from "@puppeteer/browsers";
import puppeteer from "puppeteer-core";
import { PUPPETEER_REVISIONS } from "puppeteer-core/internal/revisions.js";
import type { CarouselDocument } from "@content-gen/domain/carousel";
import type { CarouselCaptureInput } from "@/app/internal-carousel-render/capture";
import { readAsset } from "./asset-storage";
import { storedZip } from "./carousel-export";
import { CAROUSEL_RENDER_HEADER, CAROUSEL_RENDER_PATH, issueCarouselRenderTicket } from "./carousel-render-ticket";
import { carouselAccent, carouselBrandSettings, DEFAULT_CAROUSEL_STYLE, type CarouselStyle } from "./carousel-appearance";
import { resolveBrand } from "./brand-kits";

export const carouselAssetUrlPattern = /^\/api\/assets\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

function chromePath() {
  const configured = process.env.CHROME_PATH ?? process.env.CANVAS_CHROME_PATH;
  const cached = detectBrowserPlatform() && computeExecutablePath({
    browser: Browser.CHROMEHEADLESSSHELL, buildId: PUPPETEER_REVISIONS["chrome-headless-shell"],
    cacheDir: process.env.CANVAS_CHROME_CACHE || join(homedir(), ".cache", "content-gen-chrome"),
  });
  const candidates = configured ? [configured] : [
    process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "/usr/bin/chromium",
    "/usr/bin/google-chrome", cached,
  ];
  const path = candidates.find((value): value is string => Boolean(value && existsSync(value)));
  if (!path) throw new Error("No se encontró Chrome para exportar el carrusel. Configura CHROME_PATH con la ruta al ejecutable.");
  return path;
}

export function carouselRenderUrl() {
  const local = new URL(process.env.CAROUSEL_RENDER_ORIGIN || `http://127.0.0.1:${process.env.PORT || 3000}`);
  if (local.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(local.hostname) || local.username || local.password) {
    throw new Error("CAROUSEL_RENDER_ORIGIN debe apuntar al Studio en loopback (HTTP).");
  }
  return new URL(CAROUSEL_RENDER_PATH, local);
}

export async function renderCarouselExport(document: CarouselDocument, { format, slideIndex, campaignId, campaignBrandId }: {
  format: "png" | "zip"; slideIndex: number; campaignId: string; campaignBrandId?: string | null;
}) {
  const { slides, platform, caption } = document;
  const indexes = format === "zip" ? slides.map((_, index) => index) : [slideIndex];
  if (!indexes.every((index) => slides[index])) throw new Error("El índice de diapositiva está fuera de rango.");
  const style = { ...DEFAULT_CAROUSEL_STYLE, ...document.style as Partial<CarouselStyle> | undefined };
  const brand = await resolveBrand(style.brandKitId ?? campaignBrandId);
  const look = { ...style, platform, accentColor: carouselAccent(style, brand?.primaryColor), brand: carouselBrandSettings(brand) };
  const assetUrls = new Set(indexes.flatMap((index) => [slides[index].imageUrl, ...(slides[index].addedImages ?? []).map(({ url }) => url)]));
  if (look.brand?.logoUrl) assetUrls.add(look.brand.logoUrl);
  for (const url of assetUrls) {
    if (url && !carouselAssetUrlPattern.test(url)) throw new Error("El carrusel referencia una imagen externa. Súbela como asset de la campaña y reemplaza la URL para exportar.");
  }
  const url = carouselRenderUrl();
  const browser = await puppeteer.launch({
    executablePath: chromePath(), headless: true, args: process.getuid?.() === 0 ? ["--no-sandbox", "--disable-dev-shm-usage"] : [],
  }).catch(() => { throw new Error("No se pudo iniciar Chrome para exportar. Comprueba CHROME_PATH y la instalación de Chrome."); });
  try {
    const page = await browser.newPage();
    const ticket = issueCarouselRenderTicket();
    const assetReads = new Map<string, ReturnType<typeof readAsset>>();
    const height = platform === "tiktok" ? 640 : 450;
    // Misma caja CSS que el editor: el DPR 3 conserva también las texturas medidas en px.
    await page.setViewport({ width: 360, height, deviceScaleFactor: 3 });
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const incoming = new URL(request.url());
      if (incoming.href === url.href && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        return request.continue({ headers: { ...request.headers(), [CAROUSEL_RENDER_HEADER]: ticket } });
      }
      if (!request.isNavigationRequest() && incoming.host === url.host && ["http:", "ws:"].includes(incoming.protocol) && incoming.pathname.startsWith("/_next/")) return request.continue();
      const asset = incoming.origin === url.origin && request.resourceType() === "image" && !incoming.search && assetUrls.has(incoming.pathname)
        ? carouselAssetUrlPattern.exec(incoming.pathname) : null;
      if (!asset) return request.abort();
      const [, id] = asset;
      if (!assetReads.has(id)) assetReads.set(id, readAsset(id));
      return assetReads.get(id)!.then((file) => {
        const allowedCampaign = !file?.campaignId || file.campaignId === campaignId || id === brand?.logoAssetId;
        if (file && allowedCampaign && /^image\/(?:png|jpeg|webp)$/.test(file.mimeType)) return request.respond({ body: file.bytes, contentType: file.mimeType });
        return request.respond({ status: 404 });
      }, () => request.respond({ status: 404 }));
    });

    const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 60_000 });
    if (!response?.ok()) throw new Error("El Studio rechazó la página interna de render. Comprueba el puerto y BETTER_AUTH_SECRET.");
    await page.waitForSelector("[data-carousel-capture-ready]", { timeout: 60_000 });
    const files = [];
    for (const index of indexes) {
      await page.evaluate((input: CarouselCaptureInput) => window.dispatchEvent(new CustomEvent("carousel-capture", { detail: input })), { slide: slides[index], index, look });
      const frame = await page.waitForSelector(`[data-carousel-capture-index="${index}"] [data-export-slide]`);
      if (!frame) throw new Error("La diapositiva no está disponible para capturar.");
      const complete = await frame.evaluate(async (element) => {
        await globalThis.document.fonts.ready;
        const loaded = await Promise.allSettled([...element.querySelectorAll("img")].map((image) => image.decode()));
        await new Promise<void>((ready) => requestAnimationFrame(() => requestAnimationFrame(() => ready())));
        return loaded.every((result) => result.status === "fulfilled");
      });
      if (!complete) throw new Error(`No se pudo cargar una imagen de la diapositiva ${index + 1}. Comprueba que el asset exista y pertenezca a la campaña.`);
      files.push({ name: `slide-${String(index + 1).padStart(2, "0")}.png`, bytes: Buffer.from(await frame.screenshot({ type: "png" })) });
      await frame.dispose();
    }
    if (format === "png") return files[0].bytes;
    files.push({ name: "caption.txt", bytes: Buffer.from([caption.text, ...caption.hashtags].filter(Boolean).join("\n")) });
    return storedZip(files);
  } finally { await browser.close(); }
}
