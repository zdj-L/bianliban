/**
 * 在已经一次拉到目标尺寸的窗口里，用 CSS scale + fade 做展开/收起。
 * 变换原点在球锚点，260ms，cubic-bezier(0.45, 0.05, 0.2, 1)。
 * 球预览挂在 #shell（不随 #stage scale），避免结束帧球被二次缩小后空白。
 * 不在动画中改 HWND。
 */
import {
  MORPH_DURATION_MS,
  collapsePreviewLocalBox,
  morphClockToT,
  morphAddCardOpacity,
  morphBoardOpacity,
  morphChipOpacity,
  morphSurfaceOpacity,
  morphScaleAt,
  morphVisibleRect,
  type ChipDock,
  type MorphVisual,
} from "./geometry";

const STEPS = 40;

function stageEl(): HTMLElement | null {
  return document.getElementById("stage") ?? document.getElementById("app");
}

function appEl(): HTMLElement | null {
  return document.getElementById("app");
}

function shellEl(): HTMLElement | null {
  return document.getElementById("shell");
}

function surfaceEl(): HTMLElement | null {
  return document.getElementById("surface");
}

function addCardEl(): HTMLElement | null {
  return document.getElementById("add-card");
}

function chipWrapEl(): HTMLElement | null {
  return document.getElementById("chip-wrap");
}

function transformFor(x: number, y: number, sx: number, sy: number): string {
  return `translate(${x}px, ${y}px) scale(${sx}, ${sy})`;
}

function morphAt(visual: MorphVisual, t: number): { x: number; y: number; sx: number; sy: number } {
  const u = Math.min(1, Math.max(0, t));
  const { sx, sy } = morphScaleAt(visual, t);
  return { x: visual.x * (1 - u), y: visual.y * (1 - u), sx, sy };
}

function originStyle(_visual: MorphVisual): string {
  return "0 0";
}

function scaleTransform(visual: MorphVisual, t: number): string {
  const frame = morphAt(visual, t);
  return transformFor(frame.x, frame.y, frame.sx, frame.sy);
}

function keyframes(
  kind: "expand" | "collapse",
  visual: MorphVisual,
  _dock: ChipDock,
): { stage: Keyframe[]; inner: Keyframe[]; clip: Keyframe[]; board: Keyframe[]; add: Keyframe[]; chip: Keyframe[]; preview: Keyframe[]; surface: Keyframe[] } {
  const stage: Keyframe[] = [];
  const inner: Keyframe[] = [];
  const clip: Keyframe[] = [];
  const board: Keyframe[] = [];
  const add: Keyframe[] = [];
  const chip: Keyframe[] = [];
  const preview: Keyframe[] = [];
  const surface: Keyframe[] = [];
  const ball = collapsePreviewLocalBox(visual, 0);
  for (let i = 0; i <= STEPS; i += 1) {
    const offset = i / STEPS;
    const t = morphClockToT(kind, offset);
    stage.push({ offset, transform: scaleTransform(visual, t), transformOrigin: originStyle(visual) });
    inner.push({ offset, transform: "none" });
    clip.push({ offset, clipPath: "none" });
    board.push({ offset, opacity: String(morphBoardOpacity(t)) });
    add.push({ offset, opacity: String(morphAddCardOpacity(t)) });
    chip.push({ offset, opacity: String(morphChipOpacity(t)) });
    surface.push({ offset, opacity: String(morphSurfaceOpacity(t)) });
    // Ball overlay on #shell stays at end contour; only opacity crossfades.
    preview.push({
      offset,
      left: `${ball.x}px`,
      top: `${ball.y}px`,
      width: `${ball.width}px`,
      height: `${ball.height}px`,
    });
  }
  return { stage, inner, clip, board, add, chip, preview, surface };
}

function clearInlineBox(el: HTMLElement): void {
  el.style.left = "";
  el.style.top = "";
  el.style.width = "";
  el.style.height = "";
  el.style.position = "";
  el.style.overflow = "";
}

function applyShellClip(_visual: MorphVisual, _t: number, _dock: ChipDock): void {
  const shell = shellEl();
  if (shell) shell.style.clipPath = "";
  const app = appEl();
  if (app) app.style.clipPath = "";
}

function boardContentEls(): HTMLElement[] {
  const ids = ["board-view", "editor-view", "image-view", "status"];
  return ids.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
}

function applyCollapseOpacities(t: number): void {
  const add = addCardEl();
  const wrap = chipWrapEl();
  const surface = surfaceEl();
  const contentOpacity = String(morphBoardOpacity(t));
  for (const el of boardContentEls()) el.style.opacity = contentOpacity;
  if (add) add.style.opacity = String(morphAddCardOpacity(t));
  if (wrap) wrap.style.opacity = String(morphChipOpacity(t));
  // 纸面随胶囊淡入而淡出。胶囊钉在终点且已经实心时（t<=0.14），
  // 可见框还可能比胶囊大，若纸面仍不透明就是奶油尾。
  // 只改 opacity，不要在这里 display:none，以免胶囊未铺满时透洞。
  if (surface) {
    surface.hidden = false;
    surface.style.opacity = String(morphSurfaceOpacity(t));
  }
}

function applyCollapsePreviewAt(visual: MorphVisual, _t = 0): void {
  const wrap = chipWrapEl();
  if (!wrap) return;
  const box = collapsePreviewLocalBox(visual, 0);
  wrap.style.left = `${box.x}px`;
  wrap.style.top = `${box.y}px`;
  wrap.style.width = `${box.width}px`;
  wrap.style.height = `${box.height}px`;
  wrap.style.transform = "none";
}

/** Mount ball on #shell so #stage scale cannot shrink it to a speck. */
function mountBallOverlay(visual: MorphVisual, opacity: number): void {
  const shell = shellEl();
  const wrap = chipWrapEl();
  const chipBtn = document.getElementById("chip");
  const handles = document.getElementById("handles");
  shell?.classList.add("is-collapsing");
  shell?.classList.add("is-morphing");
  if (handles) handles.style.opacity = "0";
  if (chipBtn) chipBtn.hidden = false;
  if (!wrap || !shell) return;
  if (wrap.parentElement !== shell) shell.appendChild(wrap);
  wrap.hidden = false;
  wrap.classList.add("is-collapse-preview");
  wrap.style.position = "absolute";
  wrap.style.zIndex = "20";
  wrap.style.opacity = String(opacity);
  wrap.style.pointerEvents = "none";
  wrap.style.margin = "0";
  wrap.style.transform = "none";
  applyCollapsePreviewAt(visual, 0);
}

function restoreBallOverlayHome(): void {
  const wrap = chipWrapEl();
  const app = appEl();
  if (wrap && app && wrap.parentElement !== app) {
    app.appendChild(wrap);
  }
}

function clearBoardContentOpacity(): void {
  for (const el of boardContentEls()) el.style.opacity = "";
}

/**
 * Collapse: mount full-size ball on #shell (opacity 0), crossfade in.
 */
export function prepareCollapsePreview(visual: MorphVisual): void {
  mountBallOverlay(visual, 0);
  applyCollapseOpacities(1);
}

/** Expand: keep full-size ball on #shell while board HWND grows. */
export function prepareExpandOverlay(visual: MorphVisual): void {
  mountBallOverlay(visual, 1);
  applyCollapseOpacities(0);
}

export function endCollapsePreview(): void {
  const wrap = chipWrapEl();
  const surface = surfaceEl();
  const add = addCardEl();
  const handles = document.getElementById("handles");
  restoreBallOverlayHome();
  if (wrap) {
    wrap.classList.remove("is-collapse-preview");
    wrap.style.position = "";
    wrap.style.left = "";
    wrap.style.top = "";
    wrap.style.width = "";
    wrap.style.height = "";
    wrap.style.zIndex = "";
    wrap.style.opacity = "";
    wrap.style.pointerEvents = "";
    wrap.style.margin = "";
    wrap.style.transform = "";
  }
  if (surface) surface.style.opacity = "";
  if (add) add.style.opacity = "";
  if (handles) handles.style.opacity = "";
  clearBoardContentOpacity();
  shellEl()?.classList.remove("is-collapsing");
}

export function applyMorphFrame(visual: MorphVisual, t: number, dock: ChipDock = null): void {
  const stage = stageEl();
  const app = appEl();
  if (stage) {
    clearInlineBox(stage);
    stage.style.transformOrigin = originStyle(visual);
    stage.style.transform = scaleTransform(visual, t);
    stage.style.willChange = "transform, opacity";
  }
  if (app && app !== stage) {
    app.style.transformOrigin = "";
    app.style.transform = "";
    app.style.willChange = "";
    app.style.width = `${visual.window.width}px`;
    app.style.height = `${visual.window.height}px`;
  }
  applyShellClip(visual, t, dock);
  applyCollapseOpacities(t);
  const shell = shellEl();
  shell?.classList.add("is-morphing");
  shell?.classList.remove("is-chip-pinned");
  if (t < 1) {
    mountBallOverlay(visual, morphChipOpacity(t));
  } else {
    shell?.classList.remove("is-collapsing");
  }
}

export function clearMorphTransform(): void {
  const stage = stageEl();
  const app = appEl();
  for (const el of [stage, app]) {
    if (!el) continue;
    el.style.transform = "";
    el.style.transformOrigin = "";
    el.style.willChange = "";
    clearInlineBox(el);
  }
  const shell = shellEl();
  if (shell) {
    shell.style.clipPath = "";
    shell.classList.remove("is-morphing");
    shell.classList.remove("is-chip-pinned");
    shell.classList.remove("is-collapsing");
  }
  if (app) app.style.clipPath = "";
  endCollapsePreview();
}

/**
 * 收起动画最后一帧的 1:1 落地：舞台钉在悬浮球像素位置。
 * 看板保持淡出、胶囊预览保持可见，只裁出终点位置，避免清 transform 时闪出虚线卡。
 */
export function pinBoardClip(visual: MorphVisual, dock: ChipDock = null): void {
  const stage = stageEl();
  const app = appEl();
  const wrap = chipWrapEl();
  const surface = surfaceEl();
  const rect = morphVisibleRect(visual, 0);
  applyShellClip(visual, 0, dock);
  applyCollapsePreviewAt(visual, 0);
  if (stage) {
    stage.style.transform = "none";
    stage.style.transformOrigin = "";
    stage.style.willChange = "";
    stage.style.position = "absolute";
    stage.style.left = `${rect.x}px`;
    stage.style.top = `${rect.y}px`;
    stage.style.width = `${rect.width}px`;
    stage.style.height = `${rect.height}px`;
    stage.style.overflow = "hidden";
  }
  if (app && app !== stage) {
    app.style.transform = "none";
    app.style.transformOrigin = "";
    app.style.willChange = "";
    // 舞台已是胶囊盒，#app 跟着缩到 100%。再按看板宽高写 clip 会把
    // 胶囊裁空，所以这里清掉 #app 的 clip，只保留 #shell 上的终点裁剪。
    app.style.clipPath = "none";
    app.style.width = "100%";
    app.style.height = "100%";
    app.style.overflow = "hidden";
  }
  // Move ball from #shell into the 1:1 pinned stage so it stays visible until HWND shrinks.
  if (wrap) {
    const app = appEl();
    if (app && wrap.parentElement !== app) app.appendChild(wrap);
    wrap.hidden = false;
    wrap.classList.add("is-collapse-preview");
    wrap.style.position = "absolute";
    wrap.style.left = "0";
    wrap.style.top = "0";
    wrap.style.width = "100%";
    wrap.style.height = "100%";
    wrap.style.margin = "0";
    wrap.style.opacity = "1";
    wrap.style.zIndex = "5";
    wrap.style.pointerEvents = "none";
    wrap.style.transform = "none";
  }
  // 同一回合再藏纸面，避免「先空洞、再弹出胶囊」。
  if (surface) {
    surface.hidden = true;
    surface.style.opacity = "0";
  }
  const shell = shellEl();
  shell?.classList.remove("is-morphing");
  shell?.classList.add("is-chip-pinned");
}

/** 在已钉住的舞台里换成真正的悬浮球 DOM（1:1，无 transform）。 */
export function fillPinnedChip(rect: { x: number; y: number; width: number; height: number }): void {
  const stage = stageEl();
  const app = appEl();
  if (stage) {
    stage.style.transform = "none";
    stage.style.position = "absolute";
    stage.style.left = `${rect.x}px`;
    stage.style.top = `${rect.y}px`;
    stage.style.width = `${rect.width}px`;
    stage.style.height = `${rect.height}px`;
    stage.style.overflow = "hidden";
  }
  if (app && app !== stage) {
    app.style.transform = "none";
    app.style.width = "100%";
    app.style.height = "100%";
  }
  shellEl()?.classList.add("is-chip-pinned");
  shellEl()?.classList.remove("is-morphing");
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/**
 * HWND 已经收到胶囊、舞台钉在 (0, 0) 之后再撤掉钉住样式。
 * 若在缩窗同一回合里立刻 clearMorphTransform，会清掉舞台的绝对定位和宽高，
 * WebView 随后 1–2 帧画面是空的，人眼就是「缩到胶囊后闪一下再结束」。
 * 先等缩窗后的胶囊画出来，再撤钉并再等一帧，让未钉住的收起布局接上同一画面。
 */
export async function releasePinnedChipAfterHwnd(): Promise<void> {
  const shell = shellEl();
  if (shell) {
    shell.style.clipPath = "";
    shell.classList.remove("is-morphing");
    shell.classList.remove("is-collapsing");
    // 保留 is-chip-pinned 和 (0, 0) 钉住盒。立刻 clearMorphTransform
    // 会在缩窗后空出 1 帧，人眼就是「缩到胶囊再闪一下结束」。
  }
  await nextFrame();
}


/** 撤掉按大窗口计算的 clip-path，避免 HWND 收到胶囊后 inset 把画面裁空。 */
export function clearShellClip(): void {
  const shell = shellEl();
  if (shell) shell.style.clipPath = "none";
  const app = appEl();
  if (app) app.style.clipPath = "none";
}

/**
 * 等到元素盒子相对调用时发生了变化（忽略 ResizeObserver 的首次回调）。
 * 用于 HWND 缩到胶囊的同一帧里把舞台接到 (0, 0)，尽量赶在下一次绘制之前。
 */
export function afterElementBoxChange(el: HTMLElement, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof ResizeObserver !== "function") {
      resolve(false);
      return;
    }
    const start = el.getBoundingClientRect();
    let done = false;
    const finish = (changed: boolean) => {
      if (done) return;
      done = true;
      ro.disconnect();
      resolve(changed);
    };
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      const width = box ? box.width : el.getBoundingClientRect().width;
      const height = box ? box.height : el.getBoundingClientRect().height;
      if (Math.abs(width - start.width) < 0.5 && Math.abs(height - start.height) < 0.5) return;
      finish(true);
    });
    ro.observe(el);
    window.setTimeout(() => finish(false), timeoutMs);
  });
}

export async function playCssMorph(
  visual: MorphVisual,
  kind: "expand" | "collapse",
  onProgress?: (t: number) => void,
  dock: ChipDock = null,
): Promise<void> {
  const stage = stageEl();
  const fromT = kind === "expand" ? 0 : 1;
  const toT = kind === "expand" ? 1 : 0;
  applyMorphFrame(visual, fromT, dock);
  mountBallOverlay(visual, morphChipOpacity(fromT));
  applyCollapseOpacities(fromT);
  applyShellClip(visual, fromT, dock);
  onProgress?.(fromT);
  // One frame to commit styles; a second frame only lengthens the post-click pause.
  await nextFrame();
  if (!stage || typeof stage.animate !== "function") {
    applyMorphFrame(visual, toT, dock);
    if (kind === "collapse") {
      applyCollapseOpacities(toT);
      applyCollapsePreviewAt(visual, toT);
    }
    applyShellClip(visual, toT, dock);
    onProgress?.(toT);
    return;
  }
  const frames = keyframes(kind, visual, dock);
  const opts: KeyframeAnimationOptions = {
    duration: MORPH_DURATION_MS,
    easing: "linear",
    fill: "forwards",
  };
  const stageAnim = stage.animate(frames.stage, opts);
  const add = addCardEl();
  const wrap = chipWrapEl();
  const boardEls = boardContentEls();
  const boardAnims = boardEls.map((el) => el.animate(frames.board, opts));
  const addAnim = add ? add.animate(frames.add, opts) : null;
  const chipAnim = wrap ? wrap.animate(frames.chip, opts) : null;
  const previewAnim = wrap ? wrap.animate(frames.preview, opts) : null;
  const surface = surfaceEl();
  const surfaceAnim = surface ? surface.animate(frames.surface, opts) : null;
  const start = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      const raw = Math.min(1, (performance.now() - start) / MORPH_DURATION_MS);
      const t = morphClockToT(kind, raw);
      onProgress?.(t);
      if (raw < 1 && stageAnim.playState !== "finished") requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    void stageAnim.finished.then(() => resolve()).catch(() => resolve());
  });
  for (const anim of [addAnim, chipAnim, previewAnim, surfaceAnim, ...boardAnims]) {
    if (!anim) continue;
    try {
      await anim.finished;
    } catch {
      /* ignore cancellation */
    }
  }
  // 先把最终样式写进 style，再取消 WAAPI，避免 fill 被撤掉时闪一帧。
  applyMorphFrame(visual, toT, dock);
  if (kind === "collapse") {
    applyCollapseOpacities(toT);
    applyCollapsePreviewAt(visual, toT);
  }
  applyShellClip(visual, toT, dock);
  onProgress?.(toT);
  stageAnim.cancel();
  for (const anim of boardAnims) anim.cancel();
  addAnim?.cancel();
  chipAnim?.cancel();
  previewAnim?.cancel();
  surfaceAnim?.cancel();
  applyMorphFrame(visual, toT, dock);
  if (kind === "collapse") {
    applyCollapseOpacities(toT);
    applyCollapsePreviewAt(visual, toT);
  }
  applyShellClip(visual, toT, dock);
}