/** 截图标注：在抓到的底图上画形状、画笔、文字和马赛克。 */

export type AnnotateTool = "rect" | "ellipse" | "arrow" | "line" | "pen" | "text" | "mosaic";

export type StrokeWidthKey = "thin" | "medium" | "thick";

export const STROKE_WIDTH_PX: Record<StrokeWidthKey, number> = {
  thin: 2,
  medium: 4,
  thick: 7,
};

export const ANNOTATE_COLORS = [
  "#1e88e5",
  "#43a047",
  "#fdd835",
  "#424242",
  "#ffffff",
  "#e53935",
] as const;

export type AnnotateColor = (typeof ANNOTATE_COLORS)[number];

export const DEFAULT_COLOR: AnnotateColor = "#e53935";
export const DEFAULT_WIDTH: StrokeWidthKey = "medium";

export interface AnnotatePoint {
  x: number;
  y: number;
}

type ShapeStroke =
  | { kind: "rect" | "ellipse" | "line" | "arrow"; a: AnnotatePoint; b: AnnotatePoint; color: string; width: number }
  | { kind: "pen"; points: AnnotatePoint[]; color: string; width: number }
  | { kind: "text"; at: AnnotatePoint; text: string; color: string; size: number }
  | { kind: "mosaic"; blocks: { x: number; y: number; size: number; rgba: [number, number, number, number] }[] };

export interface AnnotateController {
  setTool(tool: AnnotateTool): void;
  getTool(): AnnotateTool;
  setColor(color: string): void;
  getColor(): string;
  setWidth(key: StrokeWidthKey): void;
  getWidth(): StrokeWidthKey;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  /** 文字输入框是否正打开。 */
  isEditingText(): boolean;
  /** 取消当前文字输入（不保存这段文字）。 */
  cancelText(): void;
  clear(): void;
  destroy(): void;
  exportPngBase64(): string;
}

export interface AnnotateOptions {
  host: HTMLElement;
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  onChange?: () => void;
}

export function createAnnotator(options: AnnotateOptions): AnnotateController {
  const { host, imageUrl, imageWidth, imageHeight, onChange } = options;

  const img = document.createElement("img");
  img.alt = "";
  img.draggable = false;
  img.src = imageUrl;
  Object.assign(img.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    display: "block",
    pointerEvents: "none",
    userSelect: "none",
  });

  const canvas = document.createElement("canvas");
  canvas.width = imageWidth;
  canvas.height = imageHeight;
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    display: "block",
    touchAction: "none",
  });

  if (getComputedStyle(host).position === "static") {
    host.style.position = "absolute";
  }
  host.append(img, canvas);

  const ctxRaw = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctxRaw) throw new Error("无法创建画布");
  const ctx = ctxRaw;

  const base = document.createElement("canvas");
  base.width = imageWidth;
  base.height = imageHeight;
  const baseCtxRaw = base.getContext("2d");
  if (!baseCtxRaw) throw new Error("无法创建底图");
  const baseCtx = baseCtxRaw;
  const baseReady = new Promise<void>((resolve, reject) => {
    const paint = () => {
      baseCtx.drawImage(img, 0, 0, imageWidth, imageHeight);
      resolve();
    };
    if (img.complete && img.naturalWidth) {
      paint();
      return;
    }
    img.onload = () => paint();
    img.onerror = () => reject(new Error("截图加载失败"));
  });
  void baseReady;

  let tool: AnnotateTool = "rect";
  let color: string = DEFAULT_COLOR;
  let widthKey: StrokeWidthKey = DEFAULT_WIDTH;
  const strokes: ShapeStroke[] = [];
  const redoStack: ShapeStroke[] = [];

  let drawing = false;
  let start: AnnotatePoint | null = null;
  let current: AnnotatePoint | null = null;
  let penPoints: AnnotatePoint[] = [];
  let mosaicStroke: Extract<ShapeStroke, { kind: "mosaic" }> | null = null;
  let textMode: { at: AnnotatePoint; el: HTMLInputElement } | null = null;

  function strokeWidthPx(): number {
    return STROKE_WIDTH_PX[widthKey];
  }

  function toCanvasPoint(event: PointerEvent): AnnotatePoint {
    const box = canvas.getBoundingClientRect();
    const sx = box.width > 0 ? imageWidth / box.width : 1;
    const sy = box.height > 0 ? imageHeight / box.height : 1;
    return {
      x: (event.clientX - box.left) * sx,
      y: (event.clientY - box.top) * sy,
    };
  }

  function notify(): void {
    onChange?.();
  }

  function redraw(preview: ShapeStroke | null = null): void {
    ctx.clearRect(0, 0, imageWidth, imageHeight);
    for (const stroke of strokes) drawStroke(ctx, stroke);
    if (preview) drawStroke(ctx, preview);
  }

  function commit(stroke: ShapeStroke): void {
    strokes.push(stroke);
    redoStack.length = 0;
    redraw();
    notify();
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    if (textMode) finishText(true);
    if (tool === "text") {
      // 阻止 mousedown 的默认行为（把焦点移到 body），否则刚创建并聚焦的输入框
      // 会立刻 blur，blur 处理又把空输入框删掉，导致无法输入文字。
      event.preventDefault();
      beginText(toCanvasPoint(event));
      return;
    }
    drawing = true;
    start = toCanvasPoint(event);
    current = start;
    penPoints = tool === "pen" ? [start] : [];
    mosaicStroke = tool === "mosaic" ? { kind: "mosaic", blocks: [] } : null;
    if (tool === "mosaic" && mosaicStroke) stampMosaic(mosaicStroke, start);
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drawing || !start) return;
    current = toCanvasPoint(event);
    if (tool === "pen") {
      penPoints.push(current);
      redraw({ kind: "pen", points: [...penPoints], color, width: strokeWidthPx() });
      return;
    }
    if (tool === "mosaic" && mosaicStroke) {
      stampMosaic(mosaicStroke, current);
      redraw(mosaicStroke);
      return;
    }
    redraw(previewShape(start, current));
  }

  function onPointerUp(event: PointerEvent): void {
    if (!drawing || !start) return;
    drawing = false;
    current = toCanvasPoint(event);
    canvas.releasePointerCapture?.(event.pointerId);
    if (tool === "pen") {
      if (penPoints.length >= 2) commit({ kind: "pen", points: penPoints, color, width: strokeWidthPx() });
      else redraw();
      penPoints = [];
      start = null;
      current = null;
      return;
    }
    if (tool === "mosaic" && mosaicStroke) {
      if (mosaicStroke.blocks.length > 0) commit(mosaicStroke);
      else redraw();
      mosaicStroke = null;
      start = null;
      current = null;
      return;
    }
    const shape = previewShape(start, current);
    start = null;
    current = null;
    if (!shape) {
      redraw();
      return;
    }
    if (shape.kind === "rect" || shape.kind === "ellipse" || shape.kind === "line" || shape.kind === "arrow") {
      const dx = shape.b.x - shape.a.x;
      const dy = shape.b.y - shape.a.y;
      if (Math.hypot(dx, dy) < 4) {
        redraw();
        return;
      }
    }
    commit(shape);
  }

  function previewShape(a: AnnotatePoint, b: AnnotatePoint): ShapeStroke | null {
    const width = strokeWidthPx();
    if (tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow") {
      return { kind: tool, a, b, color, width };
    }
    return null;
  }

  function stampMosaic(
    target: Extract<ShapeStroke, { kind: "mosaic" }>,
    at: AnnotatePoint,
  ): void {
    const block = Math.max(6, Math.round(strokeWidthPx() * 3));
    const radius = Math.max(block, strokeWidthPx() * 6);
    const seen = new Set(target.blocks.map((item) => item.x + "," + item.y));
    const x0 = Math.max(0, Math.floor((at.x - radius) / block) * block);
    const y0 = Math.max(0, Math.floor((at.y - radius) / block) * block);
    const x1 = Math.min(imageWidth, Math.ceil((at.x + radius) / block) * block);
    const y1 = Math.min(imageHeight, Math.ceil((at.y + radius) / block) * block);
    for (let y = y0; y < y1; y += block) {
      for (let x = x0; x < x1; x += block) {
        const cx = x + block / 2;
        const cy = y + block / 2;
        if (Math.hypot(cx - at.x, cy - at.y) > radius) continue;
        const key = x + "," + y;
        if (seen.has(key)) continue;
        seen.add(key);
        const w = Math.min(block, imageWidth - x);
        const h = Math.min(block, imageHeight - y);
        if (w <= 0 || h <= 0) continue;
        const sample = baseCtx.getImageData(x, y, w, h).data;
        let r = 0, g = 0, b = 0, a = 0;
        const n = (sample.length / 4) | 0;
        for (let i = 0; i < sample.length; i += 4) {
          r += sample[i]!;
          g += sample[i + 1]!;
          b += sample[i + 2]!;
          a += sample[i + 3]!;
        }
        target.blocks.push({
          x,
          y,
          size: block,
          rgba: [Math.round(r / n), Math.round(g / n), Math.round(b / n), Math.round(a / n)],
        });
      }
    }
  }

  function beginText(at: AnnotatePoint): void {
    const box = canvas.getBoundingClientRect();
    const sx = imageWidth > 0 ? box.width / imageWidth : 1;
    const sy = imageHeight > 0 ? box.height / imageHeight : 1;
    const hostBox = host.getBoundingClientRect();
    const el = document.createElement("input");
    el.type = "text";
    el.maxLength = 200;
    el.placeholder = "输入文字，回车确认";
    Object.assign(el.style, {
      position: "fixed",
      left: hostBox.left + at.x * sx + "px",
      top: hostBox.top + at.y * sy - 10 + "px",
      minWidth: "120px",
      padding: "4px 8px",
      border: "2px solid " + color,
      borderRadius: "4px",
      background: "rgba(255,255,255,0.95)",
      color: "#222",
      font: Math.max(14, strokeWidthPx() * 4) + 'px "Segoe UI","Microsoft YaHei UI",sans-serif',
      zIndex: "20",
      outline: "none",
    });
    document.body.append(el);
    textMode = { at, el };
    el.focus();
    el.addEventListener("keydown", (ev) => {
      // 中文输入法组词中按回车是选词，不应结束文字输入。
      if (ev.key === "Enter" && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        ev.stopPropagation();
        finishText(true);
      } else if (ev.key === "Escape") {
        // 只取消这次文字输入，不让 Esc 冒泡到 window 去丢掉整张截图。
        ev.preventDefault();
        ev.stopPropagation();
        finishText(false);
      }
    });
    el.addEventListener("blur", () => finishText(true));
  }

  function finishText(save: boolean): void {
    if (!textMode) return;
    const { at, el } = textMode;
    const value = el.value.trim();
    textMode = null;
    el.remove();
    if (save && value) {
      commit({
        kind: "text",
        at,
        text: value,
        color,
        size: Math.max(16, strokeWidthPx() * 5),
      });
    }
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", () => {
    drawing = false;
    start = null;
    current = null;
    mosaicStroke = null;
    penPoints = [];
    redraw();
  });

  return {
    setTool(next) {
      if (textMode) finishText(true);
      tool = next;
      canvas.style.cursor = next === "text" ? "text" : "crosshair";
    },
    getTool: () => tool,
    setColor(next) { color = next; },
    getColor: () => color,
    setWidth(key) { widthKey = key; },
    getWidth: () => widthKey,
    undo() {
      if (textMode) finishText(false);
      const last = strokes.pop();
      if (!last) return;
      redoStack.push(last);
      redraw();
      notify();
    },
    redo() {
      const next = redoStack.pop();
      if (!next) return;
      strokes.push(next);
      redraw();
      notify();
    },
    canUndo: () => strokes.length > 0,
    canRedo: () => redoStack.length > 0,
    isEditingText: () => textMode !== null,
    cancelText() {
      finishText(false);
    },
    clear() {
      strokes.length = 0;
      redoStack.length = 0;
      redraw();
      notify();
    },
    destroy() {
      if (textMode) finishText(false);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      img.remove();
      canvas.remove();
    },
    exportPngBase64() {
      if (textMode) finishText(true);
      const out = document.createElement("canvas");
      out.width = imageWidth;
      out.height = imageHeight;
      const octx = out.getContext("2d");
      if (!octx) throw new Error("无法导出");
      octx.drawImage(base, 0, 0);
      octx.drawImage(canvas, 0, 0);
      const url = out.toDataURL("image/png");
      return url.replace(/^data:image\/png;base64,/, "");
    },
  };
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: ShapeStroke): void {
  if (stroke.kind === "mosaic") {
    for (const block of stroke.blocks) {
      const [r, g, b, a] = block.rgba;
      ctx.fillStyle = "rgba(" + r + "," + g + "," + b + "," + a / 255 + ")";
      ctx.fillRect(
        block.x,
        block.y,
        Math.min(block.size, ctx.canvas.width - block.x),
        Math.min(block.size, ctx.canvas.height - block.y),
      );
    }
    return;
  }
  if (stroke.kind === "text") {
    ctx.fillStyle = stroke.color;
    ctx.font = "600 " + stroke.size + 'px "Segoe UI","Microsoft YaHei UI","PingFang SC",sans-serif';
    ctx.textBaseline = "top";
    ctx.fillText(stroke.text, stroke.at.x, stroke.at.y);
    return;
  }
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (stroke.kind === "pen") {
    if (stroke.points.length < 2) {
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(stroke.points[0]!.x, stroke.points[0]!.y);
    for (let i = 1; i < stroke.points.length; i++) {
      ctx.lineTo(stroke.points[i]!.x, stroke.points[i]!.y);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }
  const { a, b } = stroke;
  if (stroke.kind === "line") {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (stroke.kind === "arrow") {
    drawArrow(ctx, a, b, stroke.width);
    ctx.restore();
    return;
  }
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.y - a.y);
  if (stroke.kind === "rect") {
    ctx.strokeRect(x, y, w, h);
  } else {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, Math.max(w / 2, 0.5), Math.max(h / 2, 0.5), 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, a: AnnotatePoint, b: AnnotatePoint, width: number): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.max(10, width * 3.2);
  const hx = b.x - ux * head;
  const hy = b.y - uy * head;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(hx, hy);
  ctx.stroke();
  const px = -uy;
  const py = ux;
  const wing = head * 0.55;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(hx + px * wing, hy + py * wing);
  ctx.lineTo(hx - px * wing, hy - py * wing);
  ctx.closePath();
  ctx.fill();
}
