import { emit, listen } from "@tauri-apps/api/event";
import { cursorPosition } from "@tauri-apps/api/window";
import {
  createAnnotator,
  DEFAULT_COLOR,
  DEFAULT_WIDTH,
  type AnnotateController,
  type AnnotateTool,
  type StrokeWidthKey,
} from "./annotate";
import { captureMonitor, endCapture, grabRegion, saveCapturedPng } from "./api";
import { normalizeSelection, selectionCssRect, selectionFromPointers, type Point } from "./geometry";
import type { CaptureMonitorInfo } from "./types";

interface DragPayload {
  start: Point;
  current: Point;
}

type Phase = "select" | "grabbing" | "annotate" | "saving" | "done";

let phase: Phase = "select";
let annotator: AnnotateController | null = null;
let selectionCss: { left: number; top: number; width: number; height: number } | null = null;

void boot();

async function waitForMonitor(): Promise<CaptureMonitorInfo> {
  let last = "找不到这块屏幕";
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      return await captureMonitor();
    } catch (err) {
      last = errorText(err);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw last;
}

async function boot(): Promise<void> {
  let monitor: CaptureMonitorInfo;
  try {
    monitor = await waitForMonitor();
  } catch (err) {
    await finish(errorText(err));
    return;
  }

  const rectEl = document.querySelector<HTMLElement>("#rect");
  const shadeEl = document.querySelector<HTMLElement>("#shade");
  const hint = document.querySelector<HTMLElement>("#hint");
  const toolbarEl = document.querySelector<HTMLElement>("#toolbar");
  const styleWrap = document.querySelector<HTMLElement>("#style-row");
  const root = document.documentElement;
  let dragging = false;
  let startPromise: Promise<Point> | null = null;
  let frame = 0;

  if (!rectEl || !shadeEl || !toolbarEl) {
    await finish("截图页面不完整");
    return;
  }
  const rect = rectEl;
  const shade = shadeEl;
  const toolbar = toolbarEl;

  const drawPoints = (start: Point, current: Point) => {
    if (phase !== "select") return;
    const selection = normalizeSelection(start, current);
    const box = selectionCssRect(selection, monitor);
    if (!box || selection.width < 1 || selection.height < 1) {
      rect.hidden = true;
      shade.hidden = false;
      return;
    }
    shade.hidden = true;
    rect.hidden = false;
    rect.style.left = box.left + "px";
    rect.style.top = box.top + "px";
    rect.style.width = box.width + "px";
    rect.style.height = box.height + "px";
  };

  await listen<DragPayload>("capture-drag", (event) => {
    if (phase !== "select") return;
    drawPoints(event.payload.start, event.payload.current);
  });

  await listen("capture-annotate-lock", () => {
    if (phase === "select") {
      phase = "done"; // freeze other monitors; they will be closed with endCapture
      shade.hidden = false;
      rect.hidden = true;
      if (hint) hint.style.display = "none";
      document.body.style.cursor = "default";
    }
  });

  document.querySelector("#cancel")?.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void finish("");
  });

  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (phase === "annotate") {
      // 正在输入文字时，Esc 只取消这次文字输入，标注继续。
      if (annotator?.isEditingText()) {
        annotator.cancelText();
        return;
      }
      void discardAnnotate();
      return;
    }
    if (phase === "select") void finish("");
  });

  window.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    if (phase === "annotate") {
      void discardAnnotate();
      return;
    }
    if (phase === "select") void finish("");
  });

  root.addEventListener("pointerdown", (event) => {
    if (phase !== "select" || event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest("button, #toolbar")) return;
    dragging = true;
    startPromise = cursorPosition();
    root.setPointerCapture?.(event.pointerId);
  });

  root.addEventListener("pointermove", () => {
    if (!dragging || !startPromise || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      void paint();
    });
  });

  root.addEventListener("pointerup", () => {
    if (!dragging || !startPromise) return;
    dragging = false;
    void commit(startPromise);
  });

  root.addEventListener("pointercancel", () => {
    dragging = false;
  });

  wireToolbar(toolbar, styleWrap);

  async function paint(): Promise<void> {
    if (!dragging || !startPromise || phase !== "select") return;
    const start = await startPromise;
    const current = await cursorPosition();
    drawPoints(start, current);
    await emit("capture-drag", { start, current } satisfies DragPayload);
  }

  async function commit(pending: Promise<Point>): Promise<void> {
    if (phase !== "select") return;
    const start = await pending;
    const end = await cursorPosition();
    const selection = selectionFromPointers(start, end);
    if (!selection || phase !== "select") return;

    const box = selectionCssRect(selection, monitor);
    if (!box) return;
    selectionCss = box;

    phase = "grabbing";
    document.body.classList.add("busy");
    await emit("capture-annotate-lock", {});

    // 先清掉本页灰影，避免和 Rust clear_overlay_chrome 抢时机。
    shade.hidden = true;
    rect.style.boxShadow = "none";
    rect.style.border = "none";
    if (hint) hint.style.display = "none";

    let pngBase64: string;
    let width: number;
    let height: number;
    try {
      const grabbed = await grabRegion(selection);
      pngBase64 = grabbed.pngBase64;
      width = grabbed.width;
      height = grabbed.height;
    } catch (err) {
      document.body.classList.remove("busy");
      phase = "select";
      await finish(errorText(err));
      return;
    }

    // 抓完后遮罩窗会被重新显示；恢复页面并进入标注。
    document.body.style.opacity = "1";
    document.body.classList.remove("busy");
    document.body.classList.add("annotate");
    document.body.style.cursor = "default";
    shade.hidden = true;
    rect.hidden = false;
    rect.style.border = "2px solid #f4ecdf";
    rect.style.boxShadow = "0 0 0 100vmax rgba(20, 16, 12, 0.35)";
    rect.style.left = box.left + "px";
    rect.style.top = box.top + "px";
    rect.style.width = box.width + "px";
    rect.style.height = box.height + "px";
    rect.replaceChildren();

    try {
      annotator = createAnnotator({
        host: rect,
        imageUrl: "data:image/png;base64," + pngBase64,
        imageWidth: width > 0 ? width : Math.max(1, Math.round(box.width * monitor.scale)),
        imageHeight: height > 0 ? height : Math.max(1, Math.round(box.height * monitor.scale)),
        onChange: syncUndoButtons,
      });
    } catch (err) {
      phase = "select";
      await finish(errorText(err));
      return;
    }

    phase = "annotate";
    placeToolbar(toolbar, box);
    toolbar.classList.add("show-style");
    syncUndoButtons();
    positionStyleCaret();
  }

  async function discardAnnotate(): Promise<void> {
    if (phase !== "annotate") return;
    annotator?.destroy();
    annotator = null;
    await finish("");
  }

  async function confirmAnnotate(): Promise<void> {
    if (phase !== "annotate" || !annotator) return;
    phase = "saving";
    document.body.classList.add("busy");
    const busy = document.querySelector("#busy");
    if (busy) busy.textContent = "正在保存…";
    let message = "已添加截图。";
    try {
      const png = annotator.exportPngBase64();
      await saveCapturedPng(png);
    } catch (err) {
      message = errorText(err);
    }
    annotator.destroy();
    annotator = null;
    document.body.classList.remove("busy");
    phase = "annotate";
    await finish(message);
  }

  function syncUndoButtons(): void {
    const undo = document.querySelector<HTMLButtonElement>("#btn-undo");
    const redo = document.querySelector<HTMLButtonElement>("#btn-redo");
    if (undo) undo.disabled = !annotator?.canUndo();
    if (redo) redo.disabled = !annotator?.canRedo();
  }

  function wireToolbar(bar: HTMLElement, style: HTMLElement | null): void {
    bar.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const pick = target.closest<HTMLElement>("[data-pick]");
      if (pick) {
        const tool = pick.dataset.pick as AnnotateTool;
        selectTool(bar, tool);
        bar.querySelectorAll(".menu").forEach((m) => m.classList.remove("open"));
        event.stopPropagation();
        return;
      }

      const caret = target.closest<HTMLElement>(".caret");
      const toolBtn = target.closest<HTMLButtonElement>(".tool");
      if (caret && toolBtn) {
        const menu = (toolBtn.closest(".tool-wrap") ?? toolBtn).querySelector(".menu");
        bar.querySelectorAll(".menu").forEach((m) => {
          if (m !== menu) m.classList.remove("open");
        });
        menu?.classList.toggle("open");
        event.stopPropagation();
        return;
      }

      if (toolBtn?.dataset.tool) {
        selectTool(bar, toolBtn.dataset.tool as AnnotateTool);
        bar.querySelectorAll(".menu").forEach((m) => m.classList.remove("open"));
        return;
      }

      if (target.closest("#btn-undo")) {
        annotator?.undo();
        syncUndoButtons();
        return;
      }
      if (target.closest("#btn-redo")) {
        annotator?.redo();
        syncUndoButtons();
        return;
      }
      if (target.closest("#btn-discard")) {
        void discardAnnotate();
        return;
      }
      if (target.closest("#btn-confirm")) {
        void confirmAnnotate();
        return;
      }

      const widthBtn = target.closest<HTMLElement>("[data-width]");
      if (widthBtn?.dataset.width) {
        selectWidth(bar, widthBtn.dataset.width as StrokeWidthKey);
        return;
      }
      const colorBtn = target.closest<HTMLElement>("[data-color]");
      if (colorBtn?.dataset.color) {
        selectColor(bar, colorBtn.dataset.color);
      }
    });

    document.addEventListener("pointerdown", (event) => {
      if (!bar.contains(event.target as Node)) {
        bar.querySelectorAll(".menu").forEach((m) => m.classList.remove("open"));
      }
    });

    // defaults
    selectTool(bar, "rect");
    selectWidth(bar, DEFAULT_WIDTH);
    selectColor(bar, DEFAULT_COLOR);
    void style;
  }

  function selectTool(bar: HTMLElement, tool: AnnotateTool): void {
    annotator?.setTool(tool);
    bar.querySelectorAll<HTMLButtonElement>(".tool").forEach((btn) => {
      const group = btn.dataset.group;
      const primary = btn.dataset.tool;
      let active = primary === tool;
      if (group === "shape") active = tool === "rect" || tool === "ellipse";
      if (group === "line") active = tool === "arrow" || tool === "line";
      btn.classList.toggle("active", active);
      if (active && (group === "shape" || group === "line")) {
        btn.dataset.tool = tool;
        // update icon roughly
        updateGroupIcon(btn, tool);
      }
      btn.querySelectorAll<HTMLButtonElement>("[data-pick]").forEach((item) => {
        item.classList.toggle("active", item.dataset.pick === tool);
      });
    });
    bar.classList.toggle("show-style", true);
    positionStyleCaret();
  }

  function selectWidth(bar: HTMLElement, key: StrokeWidthKey): void {
    annotator?.setWidth(key);
    bar.querySelectorAll<HTMLElement>("[data-width]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.width === key);
    });
  }

  function selectColor(bar: HTMLElement, color: string): void {
    annotator?.setColor(color);
    bar.querySelectorAll<HTMLElement>("[data-color]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.color === color);
    });
  }

  function updateGroupIcon(btn: HTMLButtonElement, tool: AnnotateTool): void {
    const svg = btn.querySelector("svg");
    if (!svg) return;
    if (tool === "ellipse") {
      svg.innerHTML = '<ellipse cx="12" cy="12" rx="7" ry="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/>';
    } else if (tool === "rect") {
      svg.innerHTML = '<rect x="5" y="6" width="14" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/>';
    } else if (tool === "line") {
      svg.innerHTML = '<path d="M5 19 L19 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>';
    } else if (tool === "arrow") {
      svg.innerHTML = '<path d="M5 19 L19 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M11 5 H19 V13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
    }
  }

  function positionStyleCaret(): void {
    if (!styleWrap || !selectionCss) return;
    const active = toolbar.querySelector<HTMLElement>(".tool.active");
    if (!active) return;
    const barBox = toolbar.getBoundingClientRect();
    const toolBox = active.getBoundingClientRect();
    const center = toolBox.left + toolBox.width / 2 - barBox.left;
    styleWrap.style.setProperty("--caret-x", center + "px");
    // inline left for ::before via style attribute on wrap
    const beforeLeft = Math.max(16, Math.min(barBox.width - 16, center));
    styleWrap.dataset.caret = String(beforeLeft);
    const id = "annotate-caret-style";
    let tag = document.getElementById(id) as HTMLStyleElement | null;
    if (!tag) {
      tag = document.createElement("style");
      tag.id = id;
      document.head.append(tag);
    }
    const styleBox = styleWrap.getBoundingClientRect();
    const toolCenter = toolBox.left + toolBox.width / 2;
    const rel = toolCenter - styleBox.left;
    const caretLeft = Math.max(14, Math.min(Math.max(14, styleBox.width - 14), rel));
    tag.textContent = "#toolbar .style-wrap::before{left:" + caretLeft + "px;}";
  }
}

function placeToolbar(
  toolbar: HTMLElement,
  box: { left: number; top: number; width: number; height: number },
): void {
  toolbar.style.display = "flex";
  // 先放到选区下方并与右缘对齐，测尺寸后再夹进屏幕。
  const gap = 10;
  const margin = 12;
  toolbar.style.left = "0px";
  toolbar.style.top = "0px";
  const tw = toolbar.offsetWidth || 360;
  const th = toolbar.offsetHeight || 96;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = box.left + box.width - tw;
  let top = box.top + box.height + gap;
  if (top + th + margin > vh) {
    top = box.top - th - gap;
  }
  if (top < margin) top = margin;
  if (left + tw + margin > vw) left = vw - tw - margin;
  if (left < margin) left = margin;
  toolbar.style.left = left + "px";
  toolbar.style.top = top + "px";
}

async function finish(message: string): Promise<void> {
  if (phase === "done") return;
  if (phase === "grabbing" || phase === "saving") return;
  phase = "done";
  annotator?.destroy();
  annotator = null;
  try {
    await emit("capture-done", { message });
  } catch {
    // 看板没在听也要把窗口收回来。
  }
  try {
    await endCapture();
  } catch {
    // 主窗口会在命令里被重新显示。
  }
}

function errorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "截图失败";
}
