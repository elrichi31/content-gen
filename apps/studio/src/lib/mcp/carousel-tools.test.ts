import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import sharp from "sharp";
// El servidor MCP importa con el alias `@/` de Next; aquí se resuelve a mano hacia src/.
const src = fileURLToPath(new URL("../../", import.meta.url));
registerHooks({ resolve(s,c,next) {
  if(s === "next/server")return next("next/server.js",c);
  const spec=s.startsWith("@/")?pathToFileURL(src+s.slice(2)).href:s;
  try{return next(spec,c);}catch(error){if((spec.startsWith(".")||spec.startsWith("file:"))&&!/\.[a-z]+$/.test(spec))return next(`${spec}.ts`,c);throw error;}
} });
import { createTestDatabase } from "../../../../../scripts/test-db.mjs";
const db=await createTestDatabase();process.env.DATABASE_URL=db.url;
const storage = await mkdtemp(join(tmpdir(), "carousel-mcp-"));
process.env.STORAGE_ROOT = storage;
const workspaceEnv = new URL("../../../../../.env.local", import.meta.url);
if (existsSync(workspaceEnv)) {
 const local = parseEnv(readFileSync(workspaceEnv, "utf8"));
 if (local.BETTER_AUTH_SECRET) process.env.BETTER_AUTH_SECRET ??= local.BETTER_AUTH_SECRET;
 if (local.CAROUSEL_RENDER_ORIGIN) process.env.CAROUSEL_RENDER_ORIGIN ??= local.CAROUSEL_RENDER_ORIGIN;
}
try {
 const { Client }=await import("@modelcontextprotocol/sdk/client/index.js");
 const { InMemoryTransport }=await import("@modelcontextprotocol/sdk/inMemory.js");
 const { createStudioMcpServer }=await import("./server.ts");
 const { readAsset } = await import("../asset-storage.ts");
 const { carouselRenderUrl } = await import("../carousel-browser-export.ts");
 const { CAROUSEL_RENDER_HEADER, issueCarouselRenderTicket } = await import("../carousel-render-ticket.ts");
 const connect=async(scopes?:string[])=>{
  const [clientSide,serverSide]=InMemoryTransport.createLinkedPair();
  await createStudioMcpServer({origin:"http://localhost",scopes}).connect(serverSide);
  const client=new Client({name:"test",version:"1"});await client.connect(clientSide);return client;
 };
 const client=await connect();
 const call=async(name:string,args:Record<string,unknown>={})=>{
  const result=await client.callTool({name,arguments:args}, undefined, { timeout: 180_000 }) as {isError?:boolean;content:{text:string}[]};
  return {error:Boolean(result.isError),data:result.content[0].text.startsWith("{")||result.content[0].text.startsWith("[")?JSON.parse(result.content[0].text):result.content[0].text};
 };
 const readOnly=(await (await connect(["studio:read"])).listTools()).tools.map((tool)=>tool.name);
 assert.ok(readOnly.includes("listar_layouts_carrusel")&&!readOnly.includes("crear_carrusel_desde_guion"),"con solo lectura se ve la guía pero no se crea");
 assert.ok(!readOnly.includes("editar_elemento_carrusel") && !readOnly.includes("exportar_carrusel"));

 const guide=await call("listar_layouts_carrusel");
 assert.equal(guide.data.layouts.length,10);assert.ok(guide.data.estilo.surface.neon);
 assert.ok(guide.data.elementos.textOverrides.fuentes.includes("playfair"));

 const campaign=await call("crear_campana",{name:"Prueba"});
 assert.equal(campaign.error,false,String(campaign.data));
 const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#ff00ff" } }).png().toBuffer();
 const uploaded = await call("subir_asset", { campaignId: campaign.data.id, base64: image.toString("base64"), mimeType: "image/png", filename: "test.png" });
 assert.equal(uploaded.error, false, String(uploaded.data));
 const frame={x:60,y:62,width:25,height:20};
 const textOverrides={title:{frame:{x:8,y:10,width:77,height:26,rotation:15},fontSize:14,fontFamily:"playfair"}};
 const addedImage={url:uploaded.data.url,source:"upload",frame};
 const created=await call("crear_carrusel_desde_guion",{campaignId:campaign.data.id,topic:"Reciclar en casa",style:{surface:"neon",color:"#3366ff"},caption:{text:"Guarda esto.",hashtags:["#reciclaje"]},slides:[
  {layout:"cover",layoutVariant:"hero",icon:"rocket",title:"Cómo sumar *reciclaje* a tu rutina",subtitle:"Tres pasos.",textOverrides,addedImages:[addedImage]},
  {layout:"list",title:"Empieza por aquí",listItems:[{emoji:"01",text:"Separa"},{emoji:"02",text:"Reutiliza"}]},
  {layout:"bigNumber",title:"Sin cifra"},
  {layout:"cta",ctaText:"Guárdalo"},
 ]});
 // No gasta: corre al momento, sin pasar por la cola de aprobación.
 assert.equal(created.error,false,String(created.data));assert.ok(created.data.contentItemId&&!created.data.solicitudId);
 assert.deepEqual(created.data.slides.map((slide:{layout:string})=>slide.layout),["cover","list","content","cta"],"un layout sin su campo pasa a content");
 assert.equal(created.data.slides[0].layoutVariant,"hero","la variante pedida se respeta");
 assert.ok(created.data.slides[1].layoutVariant,"sin variante se reparte una");

 const stored=(await call("obtener_contenido",{id:created.data.contentItemId})).data;
 assert.equal(stored.type,"carousel");assert.equal(stored.document.data.slides[0].icon,"rocket");assert.ok(guide.data.iconos.includes("rocket"));
 assert.deepEqual(stored.document.data.style,{surface:"neon",customColor:"#3366ff",themeTouched:true},"el estilo queda como lo guarda el editor");
 assert.equal(new Set(stored.document.data.slides.map((slide:{id:string})=>slide.id)).size,4);
 assert.equal(stored.document.data.caption.hashtags[0],"#reciclaje");

 const cover = stored.document.data.slides[0];
 assert.deepEqual(cover.textOverrides, textOverrides);
 assert.match(cover.addedImages[0].id, /^[0-9a-f-]{36}$/);
 assert.deepEqual(cover.addedImages[0], { id: cover.addedImages[0].id, ...addedImage });
 let revision = stored.revision;
 const runEdit = (action: object, overrides = {}) => call("editar_elemento_carrusel", { contentItemId: stored.id, revision, slideIndex: 0, action, ...overrides });
 const edit = async (action: object, slideIndex = 0) => {
  const result = await runEdit(action, { slideIndex });
  assert.equal(result.error, false, String(result.data));
  assert.equal(result.data.revision, ++revision);
  return result.data.slide;
 };
 const titleFrame = { x: 14, y: 15, width: 68, height: 24, rotation: 25 };
 assert.deepEqual((await edit({ type: "mover", element: "title", frame: titleFrame })).textOverrides.title.frame, titleFrame);
 assert.match((await runEdit({ type: "restablecer", element: "title" }, { revision: stored.revision })).data, /revisión actual/);
 assert.match((await runEdit({ type: "mover", element: "title", frame: { ...titleFrame, x: 90 } })).data, /marco debe quedar dentro/);
 assert.match((await runEdit({ type: "restablecer", element: "title" }, { slideIndex: 99 })).data, /fuera de rango/);
 assert.match((await runEdit({ type: "tipografia", element: "quote", fontSize: 12 })).data, /no existe/);
 assert.match((await runEdit({ type: "tipografia", element: "title" })).data, /fontSize/);
 assert.deepEqual((await edit({ type: "tipografia", element: "title", fontFamily: "sora" })).textOverrides.title, { frame: titleFrame, fontSize: 14, fontFamily: "sora" });
 assert.deepEqual((await edit({ type: "restablecer", element: "title", property: "posicion" })).textOverrides.title, { fontSize: 14, fontFamily: "sora" });
 assert.deepEqual((await edit({ type: "restablecer", element: "title", property: "fuente" })).textOverrides.title, { fontSize: 14 });
 assert.equal((await edit({ type: "restablecer", element: "title" })).textOverrides, undefined);
 assert.equal((await edit({ type: "tipografia", element: "0", fontSize: 8 }, 1)).textOverrides["0"].fontSize, 8);
 assert.equal((await edit({ type: "tipografia", element: "title", fontSize: 12, fontFamily: "playfair" })).textOverrides.title.fontSize, 12);
 const createdImage = (await edit({ type: "agregar_imagen", url: uploaded.data.url })).addedImages[1];
 assert.deepEqual(createdImage.frame, { x: 30, y: 30, width: 40, height: 32 });
 const imageElement = `image:${createdImage.id}`;
 assert.deepEqual((await edit({ type: "mover", element: imageElement, frame: titleFrame })).addedImages[1].frame, titleFrame);
 await edit({ type: "mover", element: "title", frame: titleFrame });
 const aligned = await edit({ type: "alinear", elements: ["title", imageElement], alignment: "izquierda" });
 assert.equal(aligned.textOverrides.title.frame.x, 0);
 assert.equal(aligned.addedImages[1].frame.x, 0);
 const grouped = await edit({ type: "mover_grupo", elements: ["title", imageElement], dx: 5, dy: 3 });
 assert.equal(grouped.textOverrides.title.frame.x, 5);
 assert.equal(grouped.addedImages[1].frame.x, 5);
 assert.match((await runEdit({ type: "alinear", elements: ["title", "title"], alignment: "centro" })).data, /distintos/);
 assert.deepEqual((await edit({ type: "restablecer", element: imageElement })).addedImages[1].frame, createdImage.frame);
 assert.equal((await edit({ type: "quitar_imagen", id: createdImage.id })).addedImages.length, 1);
 assert.match((await runEdit({ type: "quitar_imagen", id: createdImage.id })).data, /no existe/);
 assert.deepEqual((await call("obtener_contenido", { id: stored.id })).data.document.data.slides[0].addedImages, cover.addedImages);

 const renderUrl = carouselRenderUrl();
 assert.ok(!(await (await fetch(renderUrl)).text()).includes("data-carousel-capture-shell"), "sin credencial no se monta el lienzo");
 const headers = { [CAROUSEL_RENDER_HEADER]: issueCarouselRenderTicket() };
 assert.match(await (await fetch(renderUrl, { headers })).text(), /data-carousel-capture-shell/);
 assert.ok(!(await (await fetch(renderUrl, { headers })).text()).includes("data-carousel-capture-shell"), "un ticket no sirve dos veces");

 const pngResult = await call("exportar_carrusel", { contentItemId: stored.id, format: "png", slideIndex: 0 });
 assert.equal(pngResult.error, false, String(pngResult.data));
 const png = await readAsset(pngResult.data.id);
 assert.equal(png?.campaignId, campaign.data.id);
 assert.equal(png?.mimeType, "image/png");
 const { data: pixels, info } = await sharp(png!.bytes).raw().toBuffer({ resolveWithObject: true });
 assert.deepEqual([info.width, info.height], [1080, 1350]);
 const x = Math.round((frame.x + frame.width / 2) / 100 * info.width), y = Math.round((frame.y + frame.height / 2) / 100 * info.height);
 const imagePixel = (y * info.width + x) * info.channels;
 assert.deepEqual([...pixels.subarray(imagePixel, imagePixel + 3)], [255, 0, 255], "la imagen se dibuja en el marco del override");
 const zipResult = await call("exportar_carrusel", { contentItemId: stored.id, format: "zip" });
 assert.equal(zipResult.error, false, JSON.stringify(zipResult.data));
 const zip = (await readAsset(zipResult.data.id))!.bytes;
 const offset = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28);
 assert.deepEqual(zip.subarray(offset, offset + zip.readUInt32LE(18)), png!.bytes, "la portada exportada coincide con la del ZIP");
 assert.ok(zip.includes(Buffer.from("caption.txt")));
 const rotatedFrame = grouped.textOverrides.title.frame;
 await edit({ type: "mover", element: "title", frame: { ...rotatedFrame, rotation: 0 } });
 const flatPng = await call("exportar_carrusel", { contentItemId: stored.id, format: "png", slideIndex: 0 });
 assert.equal(flatPng.error, false, JSON.stringify(flatPng.data));
 assert.notDeepEqual((await readAsset(flatPng.data.id))!.bytes, png!.bytes, "la rotación cambia la imagen exportada");
 const originalImage = `image:${cover.addedImages[0].id}`;
 const bounded = await edit({ type: "mover_grupo", elements: ["title", originalImage], dx: 100, dy: 0 });
 assert.equal(bounded.addedImages[0].frame.x, 75);
 assert.equal(bounded.textOverrides.title.frame.x, rotatedFrame.x + 15, "el grupo conserva la distancia al llegar al borde");

 const tiktok = await call("crear_carrusel_desde_guion", { campaignId: campaign.data.id, topic: "Prueba TikTok", platform: "tiktok", slides: [{ layout: "cover", title: "Portada" }, { layout: "content", title: "Segunda" }] });
 assert.equal(tiktok.error, false, String(tiktok.data));
 const tallPng = await call("exportar_carrusel", { contentItemId: tiktok.data.contentItemId, format: "png", slideIndex: 1 });
 assert.equal(tallPng.error, false, String(tallPng.data));
 const tall = await sharp((await readAsset(tallPng.data.id))!.bytes).metadata();
 assert.deepEqual([tall.width, tall.height], [1080, 1920]);

 const invalid=await call("crear_carrusel_desde_guion",{campaignId:campaign.data.id,topic:"Mal",slides:[{layout:"inventado",title:"x"}]});
 assert.equal(invalid.error,true);
 console.log("MCP carrusel: guion y ajustes guardados, edición granular con revisión, ticket de un solo uso y exportación PNG/ZIP verificadas.");
} finally {
 await db.drop();
 await rm(storage, { recursive: true, force: true });
}
