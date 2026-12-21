"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type TouchEvent } from "react";
import Moveable from "react-moveable";
import Selecto from "react-selecto";
import { flushSync } from "react-dom";
import { GripHorizontal } from "lucide-react";
import type { CarouselElementFrame } from "@content-gen/domain/carousel";
import { alignFrame, changeFrame, changeGroupFrames, elementFrame, frameStyle, withElementFrame } from "@/lib/carousel-elements";
import type { Slide } from "@/lib/slide-types";
import { SlideImageSelectionContext, SlideTextSelectionContext } from "./slides/shared";

type Drag = { element: string; frame: CarouselElementFrame; next?: CarouselElementFrame };
const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[] | undefined>;

export function CarouselCanvas({ className, slide, selected, onSelect, onEdit, onCommit, onDeleteImage, onMeasureFont, children }: {
  className: string;
  slide: Slide;
  selected: string | null;
  onSelect: (element: string | null) => void;
  onEdit: (field: string, focus: boolean) => void;
  onCommit: (slide: Slide) => void;
  onDeleteImage: (id: string) => void;
  onMeasureFont: (size: number) => void;
  children: (slide: Slide) => ReactNode;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const moveable = useRef<Moveable>(null);
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  const [group, setGroup] = useState<string[]>([]);
  const [groupFrames, setGroupFrames] = useState<Record<string, CarouselElementFrame>>({});
  const [groupPreview, setGroupPreview] = useState<Record<string, CarouselElementFrame>>();
  const [groupTargets, setGroupTargets] = useState<HTMLElement[]>([]);
  const [shift, setShift] = useState(false);
  const groupStart = useRef<Record<string, CarouselElementFrame>>({});
  const groupNext = useRef<Record<string, CarouselElementFrame> | undefined>(undefined);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<{ element: string; frame: CarouselElementFrame }>();
  const [outline, setOutline] = useState<CarouselElementFrame>();

  function measure(element: string) {
    const root = canvas.current;
    const node = root?.querySelector<HTMLElement>(`[data-slide-element="${CSS.escape(element)}"]`);
    if (!root || !node) return;
    const bounds = root.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const frame = {
      x: (rect.left - bounds.left) / bounds.width * 100,
      y: (rect.top - bounds.top) / bounds.height * 100,
      width: Math.min(100, Math.max(2, rect.width / bounds.width * 100)),
      height: Math.min(100, Math.max(2, rect.height / bounds.height * 100)),
    };
    return { node, bounds, frame: changeFrame(frame, 0, 0) };
  }

  const selectedFrame = selected ? elementFrame(slide, selected) : undefined;
  const selectionFrame = selectedFrame ?? outline;
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => setShift(event.shiftKey);
    const reset = () => setShift(false);
    window.addEventListener("keydown", key); window.addEventListener("keyup", key); window.addEventListener("blur", reset);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("keyup", key); window.removeEventListener("blur", reset); };
  }, []);
  useLayoutEffect(() => {
    if (group.length && (!selected || !group.includes(selected))) { setGroup([]); setGroupFrames({}); }
  }, [selected, group]);
  useLayoutEffect(() => {
    setGroupTargets(group.length > 1 ? [...(canvas.current?.querySelectorAll<HTMLElement>("[data-group-overlay]") ?? [])] : []);
  }, [group]);

  function selectGroup(elements: string[]) {
    const frames: Record<string, CarouselElementFrame> = {};
    for (const element of [...new Set(elements)]) {
      const measured = measure(element);
      if (measured) frames[element] = elementFrame(slide, element) ?? measured.frame;
    }
    const keys = Object.keys(frames);
    if (keys.length > 1) { setGroupFrames(frames); setGroup(keys); onSelect(keys[0]); }
    else { setGroup([]); setGroupFrames({}); onSelect(keys[0] ?? null); }
  }

  function alignGroup(alignment: "izquierda" | "centro" | "derecha" | "arriba" | "medio" | "abajo") {
    let next = slide;
    for (const element of group) {
      const frame = elementFrame(slide, element) ?? groupFrames[element];
      if (!frame) continue;
      next = withElementFrame(next, element, alignFrame(frame, alignment));
    }
    onCommit(next);
  }
  useLayoutEffect(() => {
    const inspect = () => {
      const layout = selected ? measure(selected) : undefined;
      if (!layout) {
        setOutline(undefined);
        return;
      }
      const { node, bounds } = layout;
      const frame = preview?.frame ?? selectedFrame ?? layout.frame;
      setOutline((previous) => previous && (["x", "y", "width", "height", "rotation"] as const).every((key) => Math.abs((frame[key] ?? 0) - (previous[key] ?? 0)) < 0.02) ? previous : frame);
      if (!selected?.startsWith("image:")) {
        const size = parseFloat(getComputedStyle(node).fontSize) / bounds.width * 100;
        if (Number.isFinite(size)) onMeasureFont(Math.round(size * 10) / 10);
      }
    };
    inspect();
    const observer = new ResizeObserver(inspect);
    if (canvas.current) observer.observe(canvas.current);
    const selectedNode = selected ? measure(selected)?.node : undefined;
    if (selectedNode) observer.observe(selectedNode);
    return () => observer.disconnect();
  }, [selected, selectedFrame, slide, preview, onMeasureFont]);

  function pointerDown(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".moveable-control-box, [data-group-controls]")) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-element-select]");
    const element = target?.dataset.elementSelect;
    if (event.shiftKey && element) { event.preventDefault(); event.stopPropagation(); const current = group.length ? group : selected ? [selected] : []; selectGroup(current.includes(element) && current.length > 1 ? current.filter(item => item !== element) : [...current, element]); return; }
    if (!element) { onSelect(null); return; }
    if (element === selected && (overlay || groupTargets[0])) moveable.current?.dragStart(event.nativeEvent, groupTargets[0] ?? overlay!);
  }
  function touchStart(event: TouchEvent<HTMLDivElement>) {
    const element = (event.target as HTMLElement).closest<HTMLElement>("[data-element-select]")?.dataset.elementSelect;
    if (element && element === selected && (overlay || groupTargets[0])) moveable.current?.dragStart(event.nativeEvent, groupTargets[0] ?? overlay!);
  }

  function start() {
    if (!selected) return;
    canvas.current?.focus({ preventScroll: true });
    const layout = measure(selected);
    if (layout) drag.current = { element: selected, frame: elementFrame(slide, selected) ?? layout.frame };
  }
  function update(frame: CarouselElementFrame) {
    if (!drag.current) return;
    drag.current.next = frame;
    setPreview({ element: drag.current.element, frame });
  }
  function finish() {
    const gesture = drag.current;
    drag.current = null;
    setPreview(undefined);
    if (overlay && gesture) paintOverlay(overlay, gesture.next ?? gesture.frame);
    if (gesture?.next) onCommit(withElementFrame(slide, gesture.element, gesture.next));
  }

  function paintOverlay(node: HTMLElement, frame: CarouselElementFrame) {
    node.style.left = `${frame.x}%`; node.style.top = `${frame.y}%`; node.style.width = `${frame.width}%`; node.style.height = `${frame.height}%`;
    node.style.transform = frame.rotation ? `rotate(${frame.rotation}deg)` : "";
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!selected) return;
    if (event.key === "Escape") {
      event.preventDefault();
      drag.current = null;
      setPreview(undefined);
      setGroup([]);
      setGroupPreview(undefined);
      onSelect(null);
    } else if (selected.startsWith("image:") && ["Delete", "Backspace"].includes(event.key)) {
      event.preventDefault();
      onDeleteImage(selected.slice(6));
      event.currentTarget.focus({ preventScroll: true });
    } else if (arrow[event.key] && !event.ctrlKey && !event.metaKey) {
      const measured = measure(selected);
      if (!measured) return;
      event.preventDefault();
      const [x, y] = arrow[event.key]!;
      const step = event.shiftKey ? 5 : 1;
      if (group.length > 1) {
        const frames = Object.fromEntries(group.map(element => [element, elementFrame(slide, element) ?? groupFrames[element]]));
        onCommit(Object.entries(changeGroupFrames(frames, x * step, y * step)).reduce((current, [element, frame]) => withElementFrame(current, element, frame), slide));
        event.currentTarget.focus({ preventScroll: true });
        return;
      }
      const handle = (event.target as HTMLElement).dataset.resize as "nw" | "se" | "rotate" | undefined;
      if (handle === "rotate") {
        const frame = selectedFrame ?? measured.frame;
        const rotation = (((frame.rotation ?? 0) + (x || -y) * step + 540) % 360) - 180;
        onCommit(withElementFrame(slide, selected, { ...frame, rotation }));
        return;
      }
      onCommit(withElementFrame(slide, selected, changeFrame(selectedFrame ?? measured.frame, x * step, y * step, handle)));
      if (!handle) event.currentTarget.focus({ preventScroll: true });
    }
  }

  return (
    <div ref={canvas} data-carousel-canvas tabIndex={0} role="group" aria-label="Elementos de la diapositiva"
      aria-description="Usa las flechas para mover los elementos seleccionados, Shift para acelerar, Supr para borrar una imagen añadida y Escape para deseleccionar. Los controles de tamaño y rotación también admiten flechas." className={className}
      onMouseDown={pointerDown} onTouchStart={touchStart} onKeyDown={keyDown}>
      <SlideTextSelectionContext.Provider value={(field, focus) => {
        setGroup([]);
        onEdit(String(field), focus);
        if (!focus) canvas.current?.focus({ preventScroll: true });
      }}>
        <SlideImageSelectionContext.Provider value={(id) => {
          setGroup([]);
          onSelect(`image:${id}`);
          canvas.current?.focus({ preventScroll: true });
        }}>
          {children(groupPreview ? Object.entries(groupPreview).reduce((current, [element, frame]) => withElementFrame(current, element, frame), slide) : preview ? withElementFrame(slide, preview.element, preview.frame) : slide)}
        </SlideImageSelectionContext.Provider>
      </SlideTextSelectionContext.Provider>
      {group.length > 1 ? group.map((element, index) => {
        const frame = elementFrame(slide, element) ?? groupFrames[element];
        return frame ? <div key={element} data-group-overlay={element} className="pointer-events-none z-10" style={frameStyle(frame)}>{index === 0 ? <button type="button" data-element-select={selected ?? undefined} aria-label="Mover elementos seleccionados" className="pointer-events-auto absolute top-0 left-1/2 grid h-5 w-8 -translate-x-1/2 cursor-move place-items-center border border-sky-500 bg-white text-sky-700"><GripHorizontal className="size-4" /></button> : null}</div> : null;
      }) : selected && selectionFrame ? (
        <div ref={setOverlay} className="pointer-events-none z-10" style={frameStyle(selectionFrame)}>
          <button type="button" data-element-select={selected} aria-label="Mover elemento seleccionado" title="Mover elemento seleccionado" className="pointer-events-auto absolute top-0 left-1/2 grid h-5 w-8 -translate-x-1/2 touch-none cursor-move place-items-center rounded-b border border-sky-500 bg-white text-sky-700"><GripHorizontal className="size-4" /></button>
          {(["nw", "se", "rotate"] as const).map(handle => <button key={handle} type="button" data-resize={handle} aria-label={handle === "rotate" ? "Rotar elemento con flechas" : handle === "nw" ? "Redimensionar desde arriba a la izquierda con flechas" : "Redimensionar desde abajo a la derecha con flechas"} className="sr-only focus:not-sr-only focus:pointer-events-auto focus:absolute focus:top-0 focus:left-0 focus:z-50 focus:bg-white focus:text-black">{handle === "rotate" ? "Rotar" : "Redimensionar"}</button>)}
        </div>
      ) : null}
      {selected && (overlay || groupTargets.length > 1) ? <Moveable ref={moveable} target={group.length > 1 ? groupTargets : overlay} container={canvas.current} flushSync={flushSync}
        draggable resizable={group.length < 2} rotatable={group.length < 2} keepRatio={shift || selected.startsWith("image:")} snappable snapThreshold={5} useResizeObserver
        snapDirections={{ left: true, right: true, top: true, bottom: true, center: true, middle: true }}
        elementSnapDirections={{ left: true, right: true, top: true, bottom: true, center: true, middle: true }}
        elementGuidelines={[...(canvas.current?.querySelectorAll<HTMLElement>("[data-slide-element]") ?? [])].filter(node => ![selected, ...group].includes(node.dataset.slideElement ?? ""))}
        verticalGuidelines={[0, (canvas.current?.clientWidth ?? 0) * .08, (canvas.current?.clientWidth ?? 0) / 2, (canvas.current?.clientWidth ?? 0) * .92, canvas.current?.clientWidth ?? 0]}
        horizontalGuidelines={[0, (canvas.current?.clientHeight ?? 0) * .08, (canvas.current?.clientHeight ?? 0) / 2, (canvas.current?.clientHeight ?? 0) * .92, canvas.current?.clientHeight ?? 0]}
        onDragStart={start} onResizeStart={start} onRotateStart={start}
        onDrag={e => { const frame = drag.current?.frame, root = canvas.current; if (frame && root) { e.target.style.transform = e.transform; update(changeFrame(frame, e.beforeDist[0] / root.clientWidth * 100, e.beforeDist[1] / root.clientHeight * 100)); } }}
        onResize={e => { const frame = drag.current?.frame, root = canvas.current; if (frame && root) { e.target.style.width = `${e.width}px`; e.target.style.height = `${e.height}px`; e.target.style.transform = e.drag.transform; const x = frame.x + e.drag.beforeDist[0] / root.clientWidth * 100, y = frame.y + e.drag.beforeDist[1] / root.clientHeight * 100; update({ ...frame, x: Math.max(0, x), y: Math.max(0, y), width: Math.max(2, Math.min(100 - Math.max(0, x), e.width / root.clientWidth * 100)), height: Math.max(2, Math.min(100 - Math.max(0, y), e.height / root.clientHeight * 100)) }); } }}
        onRotate={e => { const frame = drag.current?.frame; if (frame) { e.target.style.transform = e.transform; update({ ...frame, rotation: Math.round((((frame.rotation ?? 0) + e.beforeDist + 540) % 360) - 180) }); } }}
        onDragEnd={finish} onResizeEnd={finish} onRotateEnd={finish}
        onDragGroupStart={() => { groupStart.current = Object.fromEntries(group.map(element => [element, elementFrame(slide, element) ?? groupFrames[element]])); groupNext.current = undefined; canvas.current?.focus({ preventScroll: true }); }}
        onDragGroup={e => { const root = canvas.current; if (!root) return; const next = changeGroupFrames(groupStart.current, e.beforeDist[0] / root.clientWidth * 100, e.beforeDist[1] / root.clientHeight * 100); for (const event of e.events) { const element = (event.target as HTMLElement).dataset.groupOverlay!; if (next[element]) paintOverlay(event.target as HTMLElement, next[element]); } groupNext.current = next; setGroupPreview(next); }}
        onDragGroupEnd={() => { const next = groupNext.current; groupNext.current = undefined; setGroupPreview(undefined); if (next) onCommit(Object.entries(next).reduce((current, [element, frame]) => withElementFrame(current, element, frame), slide)); }} /> : null}
      {canvas.current ? <Selecto dragContainer={canvas.current} selectableTargets={["[data-carousel-canvas] [data-slide-element]"]} selectByClick={false} selectFromInside={false} hitRate={20} toggleContinueSelect={["shift"]} onDragStart={e => { if ((e.inputEvent.target as HTMLElement).closest("[data-group-controls], .moveable-control-box, [data-element-select]")) e.stop(); }} onSelectEnd={e => { if (!e.isClick && e.selected.length) selectGroup(e.selected.map(node => (node as HTMLElement).dataset.slideElement!).filter(Boolean)); }} /> : null}
      {group.length > 1 ? <div data-group-controls className="absolute left-2 top-2 z-[10000] flex flex-wrap gap-1" role="group" aria-label="Alinear elementos seleccionados">{(["izquierda", "centro", "derecha", "arriba", "medio", "abajo"] as const).map(alignment => <button key={alignment} type="button" className="rounded border bg-white px-1 text-xs text-black" onClick={() => alignGroup(alignment)}> {alignment} </button>)}</div> : null}
    </div>
  );
}
