import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CAROUSEL_RENDER_HEADER, consumeCarouselRenderTicket } from "@/lib/carousel-render-ticket";
import { CarouselCapture } from "./capture";

export const dynamic = "force-dynamic";

export default async function InternalCarouselRender() {
  if (!consumeCarouselRenderTicket((await headers()).get(CAROUSEL_RENDER_HEADER))) notFound();
  return <CarouselCapture />;
}
