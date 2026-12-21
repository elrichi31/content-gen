"use client";

import { useEffect, useState } from "react";
import { CarouselExportSlide, type CarouselExportLook } from "@/components/carousel-preview";
import type { Slide } from "@/lib/slide-types";

export type CarouselCaptureInput = { slide: Slide; index: number; look: CarouselExportLook };

export function CarouselCapture() {
  const [ready, setReady] = useState(false);
  const [input, setInput] = useState<CarouselCaptureInput>();
  useEffect(() => {
    const render = (event: Event) => setInput((event as CustomEvent<CarouselCaptureInput>).detail);
    window.addEventListener("carousel-capture", render);
    setReady(true);
    return () => window.removeEventListener("carousel-capture", render);
  }, []);
  return (
    <div data-carousel-capture-shell="" data-carousel-capture-ready={ready || undefined} data-carousel-capture-index={input?.index}>
      {input ? <CarouselExportSlide key={input.index} slide={input.slide} index={input.index} {...input.look} capture /> : null}
    </div>
  );
}
