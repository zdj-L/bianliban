/**
 * 窗口位置和截图选区。纯函数，不依赖 Tauri。
 * 屏幕矩形用物理像素。窗口宽高用逻辑像素，位置用物理像素。
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ScreenInfo {
  bounds: Rect;
  work: Rect;
  scale: number;
  primary: boolean;
}

export interface WindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChipPosition {
  x: number;
  y: number;
}

export interface WindowLayout {
  board: WindowGeometry;
  chip: ChipPosition | null;
  collapsed: boolean;
}

export interface SavedWindow {
  x: number;
  y: number;
  width: number;
  height: number;
  collapsed?: boolean;
  chipX?: number | null;
  chipY?: number | null;
}

export interface MonitorBox {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

/**
 * 展开后的默认大小，含窗口四周 10px 边距。
 * 网格为 minmax(120px, 1fr)、列距 10、左右 padding 12，再加 #app 10 和 1px 边框：
 * 两列至少约 296。336 时每列约 140，可稳定展示两列；高度 492 能放下标题、约两行卡片和状态栏。
 */
export const DEFAULT_WIDTH = 336;
export const DEFAULT_HEIGHT = 492;
/** 两列布局所需的最小逻辑宽度（不含用户再拖窄）。 */
export const TWO_COLUMN_MIN_WIDTH = 296;
export const MIN_WIDTH = 280;
export const MIN_HEIGHT = 360;
/** 上一版默认大小。恰好是这个尺寸的旧记录按新默认处理。 */
export const LEGACY_DEFAULT_WIDTH = 420;
export const LEGACY_DEFAULT_HEIGHT = 640;
/**
 * 收起态：圆形悬浮球。窗口就是球本身（无半胶囊、无文字），逻辑直径 65（t70：在 52 基础上放大 1/4，125% DPI 下物理约 81）。
 * 贴边时仍保持正圆，只吸附坐标，不再换成扁标签。
 */
export const BALL_SIZE = 65;
export const CHIP_WIDTH = BALL_SIZE;
export const CHIP_HEIGHT = BALL_SIZE;
/** 贴边仍用同一正圆尺寸（别名保留，兼容旧测试名）。 */
export const DOCK_SIDE_WIDTH = BALL_SIZE;
export const DOCK_SIDE_HEIGHT = BALL_SIZE;
export const DOCK_EDGE_WIDTH = BALL_SIZE;
export const DOCK_EDGE_HEIGHT = BALL_SIZE;
/** 靠近工作区边缘多少逻辑像素时吸附。须小于默认球离边的边距。 */
export const CHIP_SNAP_DISTANCE = 20;

export type ChipDock = "left" | "right" | "top" | "bottom" | null;

export interface ChipPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  dock: ChipDock;
}
/** 小于这个物理像素的框选当作没选中。 */
export const MIN_SELECTION = 8;

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function containsPoint(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

export function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function positiveScale(scale: number, fallback = 1): number {
  if (!Number.isFinite(scale) || scale <= 0) return fallback;
  return scale;
}

function chooseLength(preferred: number, min: number, available: number): number {
  if (!Number.isFinite(available) || available <= 0) return preferred;
  const fitted = Math.min(preferred, Math.floor(available));
  if (fitted >= min) return fitted;
  return min;
}

export function isLegacyDefaultSize(width: number, height: number): boolean {
  return Math.round(width) === LEGACY_DEFAULT_WIDTH && Math.round(height) === LEGACY_DEFAULT_HEIGHT;
}

/** 没有记住的位置时，把默认看板放在工作区正中。工作区比默认尺寸小就缩小到放得下。 */
export function defaultPlacement(work: Rect, scale: number): WindowGeometry {
  const factor = positiveScale(scale);
  const availableW = work.width / factor;
  const availableH = work.height / factor;
  const width = chooseLength(DEFAULT_WIDTH, MIN_WIDTH, availableW);
  const height = chooseLength(DEFAULT_HEIGHT, MIN_HEIGHT, availableH);
  return {
    x: Math.round(work.x + ((availableW - width) / 2) * factor),
    y: Math.round(work.y + ((availableH - height) / 2) * factor),
    width,
    height,
  };
}

export function sanitizeSize(width: number, height: number): { width: number; height: number } {
  const w = Number.isFinite(width) ? Math.round(width) : DEFAULT_WIDTH;
  const h = Number.isFinite(height) ? Math.round(height) : DEFAULT_HEIGHT;
  return {
    width: Math.min(10000, Math.max(MIN_WIDTH, w)),
    height: Math.min(10000, Math.max(MIN_HEIGHT, h)),
  };
}

function scaleNear(screens: ScreenInfo[], x: number, y: number): number {
  return pickScreen(screens, x, y).scale;
}

function pickScreen(screens: ScreenInfo[], x: number, y: number): ScreenInfo {
  const hit = screens.find((screen) => containsPoint(screen.bounds, { x, y }));
  const screen = hit ?? screens.find((item) => item.primary) ?? screens[0];
  return screen ?? { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, work: { x: 0, y: 0, width: 1920, height: 1040 }, scale: 1, primary: true };
}

function workNear(screens: ScreenInfo[], x: number, y: number): { work: Rect; scale: number } {
  const screen = pickScreen(screens, x, y);
  return { work: screen.work, scale: positiveScale(screen.scale) };
}

function physicalRect(geo: WindowGeometry, scale: number): Rect {
  const factor = positiveScale(scale);
  return { x: geo.x, y: geo.y, width: geo.width * factor, height: geo.height * factor };
}

/** 把窗口尽量完整地留在工作区内。窗口比工作区大时贴在工作区原点。 */
export function clampToWorkArea(geo: WindowGeometry, work: Rect, scale: number): WindowGeometry {
  const factor = positiveScale(scale);
  const physW = geo.width * factor;
  const physH = geo.height * factor;
  let x = geo.x;
  let y = geo.y;
  if (physW <= work.width) {
    x = Math.min(Math.max(x, work.x), work.x + work.width - physW);
  } else {
    x = work.x;
  }
  if (physH <= work.height) {
    y = Math.min(Math.max(y, work.y), work.y + work.height - physH);
  } else {
    y = work.y;
  }
  return { x: Math.round(x), y: Math.round(y), width: geo.width, height: geo.height };
}

export function defaultChipPlacement(work: Rect, scale: number): ChipPosition {
  const factor = positiveScale(scale);
  const margin = 28 * factor;
  const placed = clampToWorkArea(
    {
      x: work.x + work.width - CHIP_WIDTH * factor - margin,
      y: work.y + work.height - CHIP_HEIGHT * factor - margin,
      width: CHIP_WIDTH,
      height: CHIP_HEIGHT,
    },
    work,
    factor,
  );
  return { x: placed.x, y: placed.y };
}

function validChip(chip: ChipPosition | null | undefined, screens: ScreenInfo[]): ChipPosition | null {
  if (!chip || !Number.isFinite(chip.x) || !Number.isFinite(chip.y)) return null;
  const physical = physicalRect({ x: chip.x, y: chip.y, width: CHIP_WIDTH, height: CHIP_HEIGHT }, scaleNear(screens, chip.x, chip.y));
  if (!screens.some((screen) => intersects(physical, screen.bounds))) return null;
  const placed = placeChip(chip, screens, false);
  return { x: placed.x, y: placed.y };
}

export function chipSize(_dock: ChipDock): { width: number; height: number } {
  // 贴边与自由态同一正圆，避免收起结束时外形从半胶囊跳成圆球。
  return { width: CHIP_WIDTH, height: CHIP_HEIGHT };
}

/**
 * 把胶囊放到工作区内。snap 为真时，靠近或超出边缘就吸附成贴边标签；
 * 否则只在已经贴齐或伸出边缘时恢复贴边样式（启动时推断）。
 * 贴边后整个窗口都在工作区里，不会被屏幕边或任务栏裁掉。
 */
export function placeChip(
  chip: ChipPosition & { width?: number; height?: number },
  screens: ScreenInfo[],
  snap = false,
): ChipPlacement {
  const primary = screens.find((screen) => screen.primary) ?? screens[0];
  if (!Number.isFinite(chip.x) || !Number.isFinite(chip.y)) {
    if (!primary) return { x: 80, y: 80, width: CHIP_WIDTH, height: CHIP_HEIGHT, dock: null };
    const fallback = defaultChipPlacement(primary.work, primary.scale);
    return { ...fallback, width: CHIP_WIDTH, height: CHIP_HEIGHT, dock: null };
  }
  const { work, scale } = workNear(screens, chip.x, chip.y);
  const factor = positiveScale(scale);
  const measureW = (chip.width && chip.width > 0 ? chip.width : CHIP_WIDTH) * factor;
  const measureH = (chip.height && chip.height > 0 ? chip.height : CHIP_HEIGHT) * factor;
  const dock = snap
    ? pickDock(chip.x, chip.y, measureW, measureH, work, CHIP_SNAP_DISTANCE * factor)
    : pickDock(chip.x, chip.y, measureW, measureH, work, 6);
  const size = chipSize(dock);
  if (!dock) {
    const clamped = clampToWorkArea(
      { x: chip.x, y: chip.y, width: size.width, height: size.height },
      work,
      factor,
    );
    return { x: clamped.x, y: clamped.y, width: size.width, height: size.height, dock: null };
  }
  return flushDock(chip.x, chip.y, dock, work, factor);
}

function edgeGaps(x: number, y: number, physW: number, physH: number, work: Rect): Record<"left" | "right" | "top" | "bottom", number> {
  return {
    left: x - work.x,
    right: work.x + work.width - (x + physW),
    top: y - work.y,
    bottom: work.y + work.height - (y + physH),
  };
}

function pickDock(
  x: number,
  y: number,
  physW: number,
  physH: number,
  work: Rect,
  snapPx: number,
): ChipDock {
  const gaps = edgeGaps(x, y, physW, physH, work);
  const sides: Array<"left" | "right" | "top" | "bottom"> = ["left", "right", "top", "bottom"];
  const candidates = sides.filter((side) => gaps[side] <= snapPx);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const delta = gaps[a] - gaps[b];
    if (delta !== 0) return delta;
    const axis = (side: typeof a) => (side === "left" || side === "right" ? 0 : 1);
    return axis(a) - axis(b);
  });
  return candidates[0];
}

function flushDock(x: number, y: number, dock: Exclude<ChipDock, null>, work: Rect, scale: number): ChipPlacement {
  const size = chipSize(dock);
  const physW = size.width * scale;
  const physH = size.height * scale;
  let nextX = x;
  let nextY = y;
  if (dock === "right") nextX = work.x + work.width - physW;
  else if (dock === "left") nextX = work.x;
  else if (dock === "bottom") nextY = work.y + work.height - physH;
  else nextY = work.y;
  if (dock === "left" || dock === "right") {
    if (physH <= work.height) nextY = Math.min(Math.max(y, work.y), work.y + work.height - physH);
    else nextY = work.y;
  } else if (physW <= work.width) {
    nextX = Math.min(Math.max(x, work.x), work.x + work.width - physW);
  } else {
    nextX = work.x;
  }
  return { x: Math.round(nextX), y: Math.round(nextY), width: size.width, height: size.height, dock };
}

/** 小于这个物理像素的位移视为左上角没动（DPI 取整噪声），收起只改尺寸。 */
export const ORIGIN_TOLERANCE = 2;

export function originShifted(
  from: { x: number; y: number },
  to: { x: number; y: number },
  tolerance = ORIGIN_TOLERANCE,
): boolean {
  return Math.abs(from.x - to.x) > tolerance || Math.abs(from.y - to.y) > tolerance;
}

/**
 * 收起落点就是展开前的那颗胶囊，不再走「展开平移过就回 homeChip」或左右贴边 y 锁。
 * 传入的 savedChip 应是胶囊的屏幕坐标（展开时记下，看板被拖走则随锚点偏移更新）。
 */
export function collapseTarget(
  board: WindowGeometry,
  savedChip: (ChipPosition & { width?: number; height?: number }) | null,
  screens: ScreenInfo[],
): ChipPlacement {
  const home =
    savedChip && Number.isFinite(savedChip.x) && Number.isFinite(savedChip.y)
      ? savedChip
      : { x: board.x, y: board.y };
  return placeChip(home, screens, false);
}

export interface PhysicalFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 把窗口从 from 收到/长到 to 的物理像素过渡帧。
 * 左上角几乎没动时锁定 x/y，只插值右缘和底边，避免 1px 来回晃。
 * 需要回原位时对左、上、右、下四边分别做物理像素插值，再反推宽高，
 * 保证各边单调靠近终点，不会因逻辑像素×DPI 取整让右缘左右抖。
 */
export function motionFrames(
  from: WindowGeometry,
  to: WindowGeometry,
  scale: number,
  steps = 10,
): PhysicalFrame[] {
  const factor = positiveScale(scale);
  const lock = !originShifted(from, to);
  const x0 = Math.round(from.x);
  const y0 = Math.round(from.y);
  const r0 = x0 + Math.max(1, Math.round(from.width * factor));
  const b0 = y0 + Math.max(1, Math.round(from.height * factor));
  const x1 = lock ? x0 : Math.round(to.x);
  const y1 = lock ? y0 : Math.round(to.y);
  const r1 = x1 + Math.max(1, Math.round(to.width * factor));
  const b1 = y1 + Math.max(1, Math.round(to.height * factor));
  const count = Math.max(1, Math.round(steps));
  const frames: PhysicalFrame[] = [];
  for (let i = 1; i <= count; i += 1) {
    const t = i === count ? 1 : 1 - (1 - i / count) ** 2;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    const r = Math.round(r0 + (r1 - r0) * t);
    const b = Math.round(b0 + (b1 - b0) * t);
    frames.push({
      x,
      y,
      width: Math.max(1, r - x),
      height: Math.max(1, b - y),
    });
  }
  return frames;
}

/**
 * 收起时的胶囊位置。优先回到展开前记住的原位（可贴边），否则用看板左上角。
 */
export function collapsePlacement(
  board: WindowGeometry,
  savedChip: ChipPosition | null,
  screens: ScreenInfo[],
): ChipPlacement {
  if (savedChip && Number.isFinite(savedChip.x) && Number.isFinite(savedChip.y)) {
    const physical = physicalRect(
      { x: savedChip.x, y: savedChip.y, width: CHIP_WIDTH, height: CHIP_HEIGHT },
      scaleNear(screens, savedChip.x, savedChip.y),
    );
    if (screens.some((screen) => intersects(physical, screen.bounds))) {
      return placeChip(savedChip, screens, true);
    }
  }
  return placeChip({ x: board.x, y: board.y }, screens, true);
}

/**
 * 交互收起：左上角钉在当前看板原点，只把宽高收到胶囊大小。不跳回旧的胶囊坐标。
 */
export function shrinkToChip(board: WindowGeometry, screens: ScreenInfo[]): WindowGeometry {
  const { work, scale } = workNear(screens, board.x, board.y);
  return clampToWorkArea(
    { x: board.x, y: board.y, width: CHIP_WIDTH, height: CHIP_HEIGHT },
    work,
    scale,
  );
}

/**
 * 展开用的目标尺寸：至少是默认两列大小，若用户曾把窗口拖得更大则沿用。
 * 只有整个工作区放不下时才缩小，且尽量不低于两列最小宽度。
 */
export function expandSize(
  savedBoard: WindowGeometry,
  work: Rect,
  scale: number,
): { width: number; height: number } {
  const saved = sanitizeSize(savedBoard.width, savedBoard.height);
  const preferred = {
    width: Math.max(saved.width, DEFAULT_WIDTH),
    height: Math.max(saved.height, DEFAULT_HEIGHT),
  };
  const factor = positiveScale(scale);
  const availW = work.width / factor;
  const availH = work.height / factor;
  return {
    width: fitToWork(preferred.width, TWO_COLUMN_MIN_WIDTH, MIN_WIDTH, availW),
    height: fitToWork(preferred.height, MIN_HEIGHT, MIN_HEIGHT, availH),
  };
}

function fitToWork(preferred: number, keep: number, min: number, available: number): number {
  if (!Number.isFinite(available) || available <= 0) return preferred;
  if (available >= preferred) return preferred;
  const fitted = Math.floor(available);
  if (fitted >= keep) return fitted;
  if (fitted >= min) return fitted;
  return min;
}

export interface OpenDirection {
  openX: "left" | "right";
  openY: "up" | "down";
}

export interface BoardLayoutFromChip {
  board: WindowGeometry;
  chip: ChipPlacement;
  /** 胶囊左上角相对看板窗口的 CSS 像素。 */
  chipOffset: { x: number; y: number };
  openX: "left" | "right";
  openY: "up" | "down";
  shrunk: boolean;
}

/**
 * 从胶囊朝屏幕内侧打开。贴右边向左，贴左边向右，贴上边向下，贴下边向上。
 * 自由胶囊空间足够则向右下打开，否则换向；仍不够就缩小纸面。绝不移动胶囊。
 */
export function chooseOpenDirection(
  chip: ChipPlacement,
  preferred: { width: number; height: number },
  work: Rect,
  scale: number,
): OpenDirection {
  const factor = positiveScale(scale);
  const prefW = preferred.width * factor;
  const prefH = preferred.height * factor;
  const chipRight = chip.x + chip.width * factor;
  const chipBottom = chip.y + chip.height * factor;
  const workRight = work.x + work.width;
  const workBottom = work.y + work.height;
  const fits = (value: number, edge: number): boolean => value <= edge + 0.5;

  if (chip.dock === "right") {
    return { openX: "left", openY: fits(chip.y + prefH, workBottom) ? "down" : "up" };
  }
  if (chip.dock === "left") {
    return { openX: "right", openY: fits(chip.y + prefH, workBottom) ? "down" : "up" };
  }
  if (chip.dock === "top") {
    return { openY: "down", openX: fits(chip.x + prefW, workRight) ? "right" : "left" };
  }
  if (chip.dock === "bottom") {
    return { openY: "up", openX: fits(chip.x + prefW, workRight) ? "right" : "left" };
  }

  const fitR = fits(chip.x + prefW, workRight);
  const fitD = fits(chip.y + prefH, workBottom);
  const fitL = chipRight - prefW >= work.x - 0.5;
  const fitU = chipBottom - prefH >= work.y - 0.5;
  const spaceR = workRight - chip.x;
  const spaceL = chipRight - work.x;
  const spaceD = workBottom - chip.y;
  const spaceU = chipBottom - work.y;
  return {
    openX: fitR ? "right" : fitL ? "left" : spaceR >= spaceL ? "right" : "left",
    openY: fitD ? "down" : fitU ? "up" : spaceD >= spaceU ? "down" : "up",
  };
}

function physRound(logical: number, scale: number): number {
  return Math.max(1, Math.round(logical * positiveScale(scale)));
}

/**
 * 由当前胶囊算出展开后的看板外框。胶囊屏幕坐标不变；空间不足时缩小纸面。
 */
export function layoutBoardFromChip(
  chip: ChipPosition & { width?: number; height?: number; dock?: ChipDock },
  savedBoard: WindowGeometry,
  screens: ScreenInfo[],
): BoardLayoutFromChip {
  const placed = placeChip(
    { x: chip.x, y: chip.y, width: chip.width, height: chip.height },
    screens,
    false,
  );
  const { work, scale } = workNear(screens, placed.x, placed.y);
  const factor = positiveScale(scale);
  const preferred = expandSize(savedBoard, work, scale);
  const dir = chooseOpenDirection(placed, preferred, work, factor);

  const chipW = physRound(placed.width, factor);
  const chipH = physRound(placed.height, factor);
  const chipRight = placed.x + chipW;
  const chipBottom = placed.y + chipH;
  const workRight = work.x + work.width;
  const workBottom = work.y + work.height;

  const maxW =
    dir.openX === "right"
      ? Math.max(chipW, workRight - placed.x)
      : Math.max(chipW, chipRight - work.x);
  const maxH =
    dir.openY === "down"
      ? Math.max(chipH, workBottom - placed.y)
      : Math.max(chipH, chipBottom - work.y);

  let boardW = Math.min(physRound(preferred.width, factor), Math.floor(maxW));
  let boardH = Math.min(physRound(preferred.height, factor), Math.floor(maxH));
  boardW = Math.max(chipW, boardW);
  boardH = Math.max(chipH, boardH);

  let boardX = dir.openX === "right" ? placed.x : chipRight - boardW;
  let boardY = dir.openY === "down" ? placed.y : chipBottom - boardH;
  if (boardX < work.x) {
    boardW = Math.max(chipW, Math.min(boardW, chipRight - work.x));
    boardX = chipRight - boardW;
    if (boardX < work.x) boardX = work.x;
  }
  if (boardY < work.y) {
    boardH = Math.max(chipH, Math.min(boardH, chipBottom - work.y));
    boardY = chipBottom - boardH;
    if (boardY < work.y) boardY = work.y;
  }
  if (boardX + boardW > workRight) boardW = Math.max(chipW, workRight - boardX);
  if (boardY + boardH > workBottom) boardH = Math.max(chipH, workBottom - boardY);
  if (boardX > placed.x) boardX = placed.x;
  if (boardY > placed.y) boardY = placed.y;
  if (boardX + boardW < chipRight) boardW = chipRight - boardX;
  if (boardY + boardH < chipBottom) boardH = chipBottom - boardY;

  const board: WindowGeometry = {
    x: Math.round(boardX),
    y: Math.round(boardY),
    width: boardW / factor,
    height: boardH / factor,
  };
  const shrunk =
    boardW + 0.5 < physRound(preferred.width, factor) ||
    boardH + 0.5 < physRound(preferred.height, factor);
  return {
    board,
    chip: placed,
    chipOffset: {
      x: (placed.x - board.x) / factor,
      y: (placed.y - board.y) / factor,
    },
    openX: dir.openX,
    openY: dir.openY,
    shrunk,
  };
}

/**
 * 从胶囊展开看板。朝内侧打开（或自由胶囊向右下，不够则换向/缩小），胶囊屏幕位置不变。
 */
export function expandPlacement(
  savedBoard: WindowGeometry,
  chip: ChipPosition,
  screens: ScreenInfo[],
): WindowGeometry {
  return layoutBoardFromChip(chip, savedBoard, screens).board;
}

/**
 * 记住的窗口和任意一块屏幕有交集就放回原处，否则回到主屏工作区中央。
 * 完全落到屏幕外面的旧位置不用。恰好是上一版默认 420×640 的尺寸改用新默认。
 */
export function resolvePlacement(saved: WindowGeometry | null, screens: ScreenInfo[]): WindowGeometry {
  const primary = screens.find((screen) => screen.primary) ?? screens[0];
  if (!primary) {
    return { x: 80, y: 80, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }
  const fallback = defaultPlacement(primary.work, primary.scale);
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return fallback;
  const size = isLegacyDefaultSize(saved.width, saved.height)
    ? sanitizeSize(DEFAULT_WIDTH, DEFAULT_HEIGHT)
    : sanitizeSize(saved.width, saved.height);
  const scale = scaleNear(screens, saved.x, saved.y);
  const physical: Rect = {
    x: saved.x,
    y: saved.y,
    width: size.width * scale,
    height: size.height * scale,
  };
  if (!screens.some((screen) => intersects(physical, screen.bounds))) return fallback;
  if (isLegacyDefaultSize(saved.width, saved.height)) {
    const oldCenter = legacyCentered(primary.work, primary.scale);
    if (Math.round(saved.x) === oldCenter.x && Math.round(saved.y) === oldCenter.y) {
      return fallback;
    }
  }
  return { x: Math.round(saved.x), y: Math.round(saved.y), width: size.width, height: size.height };
}

function legacyCentered(work: Rect, scale: number): { x: number; y: number } {
  const factor = positiveScale(scale);
  const availableW = work.width / factor;
  const availableH = work.height / factor;
  const width = chooseLength(LEGACY_DEFAULT_WIDTH, MIN_WIDTH, availableW);
  const height = chooseLength(LEGACY_DEFAULT_HEIGHT, MIN_HEIGHT, availableH);
  return {
    x: Math.round(work.x + ((availableW - width) / 2) * factor),
    y: Math.round(work.y + ((availableH - height) / 2) * factor),
  };
}

export function layoutFromSaved(saved: SavedWindow | null): WindowLayout | null {
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return null;
  const chip =
    Number.isFinite(saved.chipX) && Number.isFinite(saved.chipY)
      ? { x: saved.chipX as number, y: saved.chipY as number }
      : null;
  return {
    board: { x: saved.x, y: saved.y, width: saved.width, height: saved.height },
    chip,
    collapsed: Boolean(saved.collapsed),
  };
}

/** 启动时决定当前窗口该是看板还是胶囊，并把两者都钳进工作区。 */
export function resolveLayout(saved: WindowLayout | null, screens: ScreenInfo[]): WindowLayout {
  const board = resolvePlacement(saved?.board ?? null, screens);
  const { work, scale } = workNear(screens, board.x, board.y);
  const clampedBoard = clampToWorkArea(board, work, scale);
  const chip = validChip(saved?.chip ?? null, screens);
  if (saved?.collapsed) {
    const current = collapsePlacement(clampedBoard, chip, screens);
    return { board: clampedBoard, chip: { x: current.x, y: current.y }, collapsed: true };
  }
  return { board: clampedBoard, chip, collapsed: false };
}

export function normalizeSelection(start: Point, end: Point): Rect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

/** 物理像素选区。太小或坐标无效时返回 null，调用方保持截图状态、不入库。 */
export function selectionFromPointers(start: Point, end: Point, min = MIN_SELECTION): Rect | null {
  if (![start.x, start.y, end.x, end.y].every((value) => Number.isFinite(value))) return null;
  const rect = normalizeSelection(start, end);
  if (rect.width < min || rect.height < min) return null;
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/** 把物理像素选区换成某块屏幕遮罩上的 CSS 像素，用来画选框。 */
export function selectionCssRect(
  selection: Rect,
  monitor: MonitorBox,
): { left: number; top: number; width: number; height: number } | null {
  const hit = intersection(selection, {
    x: monitor.x,
    y: monitor.y,
    width: monitor.width,
    height: monitor.height,
  });
  if (!hit) return null;
  const scale = positiveScale(monitor.scale);
  return {
    left: (hit.x - monitor.x) / scale,
    top: (hit.y - monitor.y) / scale,
    width: hit.width / scale,
    height: hit.height / scale,
  };
}

export const MORPH_DURATION_MS = 260;

/** CSS 展开/收起的起始（或收起终点）视觉：窗口一次拉到看板尺寸，面板绕胶囊中心缩放并淡入。 */
export interface MorphVisual {
  /** 动画期间的 HWND 外框：物理像素坐标，逻辑像素宽高。 */
  window: WindowGeometry;
  /** 球左上角相对看板窗口的 CSS 像素偏移。空间足够时为 0。 */
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
}

/**
 * 由看板外框和胶囊外框算出 CSS morph。
 * 展开：若 HWND 还不是看板则先一次拉到 window，再从胶囊 scale 动画到 1。
 * 收起：先做反向 CSS 动画，窗口暂时保持看板大小；动画结束并稳定后再一次把 HWND 收到胶囊。
 */
export function cssMorph(
  board: WindowGeometry,
  chip: { x: number; y: number; width: number; height: number },
  scale: number,
): MorphVisual {
  const factor = positiveScale(scale);
  const width = Math.max(1, chip.width);
  const height = Math.max(1, chip.height);
  const boardW = Math.max(1, board.width);
  const boardH = Math.max(1, board.height);
  return {
    window: board,
    x: (chip.x - board.x) / factor,
    y: (chip.y - board.y) / factor,
    scaleX: width / boardW,
    scaleY: height / boardH,
  };
}

/** 展开若需要改 HWND，只在 CSS 之前拉到看板。收起不在动画过程中改 HWND，只在 CSS 结束后收到胶囊。 */
export type MorphHwndWhen = "before-css" | "after-css";

export interface MorphHwndOp {
  when: MorphHwndWhen;
  geometry: WindowGeometry;
}

export function sameWindowGeometry(
  a: WindowGeometry,
  b: WindowGeometry,
  scale: number,
  px = 2,
): boolean {
  const factor = positiveScale(scale);
  return (
    Math.abs(a.x - b.x) <= px &&
    Math.abs(a.y - b.y) <= px &&
    Math.abs(a.width * factor - b.width * factor) <= px &&
    Math.abs(a.height * factor - b.height * factor) <= px
  );
}

/** 窗口是否明显大于胶囊（收起后保持看板大小的状态）。 */
export function windowHoldsChip(
  window: { width: number; height: number },
  chip: { width: number; height: number },
): boolean {
  return window.width >= chip.width + 8 && window.height >= chip.height + 8;
}

export function morphHwndOps(
  kind: "expand" | "collapse",
  board: WindowGeometry,
  chip: { x: number; y: number; width: number; height: number },
  current?: WindowGeometry | null,
  scale = 1,
): MorphHwndOp[] {
  if (kind === "collapse") {
    return [{ when: "after-css", geometry: { x: chip.x, y: chip.y, width: chip.width, height: chip.height } }];
  }
  if (current && sameWindowGeometry(current, board, scale)) return [];
  return [{ when: "before-css", geometry: board }];
}

/** 展开态 #app 的四边内边距。收起预览要回退这么多，才能贴齐边框原点。 */
export const BOARD_APP_PADDING = 10;

/**
 * 收起预览层在尚未切到 collapsed 内边距的 #app 里、t=0（无变换或已钉住）时的位置和尺寸。
 * 尺寸必须与目标胶囊一致；位置抵消展开态 10px 内边距，使预览贴齐舞台边框。
 */
export function collapsePreviewBox(chip: { width: number; height: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return {
    x: -BOARD_APP_PADDING,
    y: -BOARD_APP_PADDING,
    width: chip.width,
    height: chip.height,
  };
}

/**
 * 收起/展开时球预览挂在 #shell 上（不受 #stage scale 影响），
 * 窗口坐标下始终钉在结束轮廓 = morphVisibleRect(morph, 0)。
 * 旧实现把预览放在已缩放的 #app 里，结束帧球被再缩成 chip×(chip/board)≈几像素，
 * 看板淡出后出现「板和球都看不见」的空白帧。
 */
export function collapsePreviewLocalBox(morph: MorphVisual, _t = 0): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return {
    x: morph.x,
    y: morph.y,
    width: morph.window.width * morph.scaleX,
    height: morph.window.height * morph.scaleY,
  };
}

/**
 * 球预览在大窗口里的 CSS 盒；与 morphVisibleRect(morph, 0) 相同。
 */
export function collapsePreviewWindowBox(morph: MorphVisual, t = 0): Rect {
  return collapsePreviewLocalBox(morph, t);
}

export interface CollapseEndCommit {
  /** CSS 结束时大窗口里的可见轮廓（CSS 像素）。回位时是 home 相对矩形，无平移时在左上原点。 */
  endContour: Rect;
  /** 预览/真正胶囊的尺寸，与 endContour、目标胶囊一致。 */
  preview: { width: number; height: number };
  /** HWND 仍是看板时舞台要钉住的位置。回位时不能是 (0, 0)。 */
  pinInBoard: { x: number; y: number; width: number; height: number };
  /** CSS 结束后唯一一次 HWND 变更：直接收到真正胶囊外框（位置+尺寸一起，逻辑宽高）。 */
  hwnd: WindowGeometry;
  /** 与 CSS 结束帧可见轮廓相同的屏幕物理像素框，供 SetWindowPos 使用，避免再算一轮宽高。 */
  hwndPhysical: Rect;
  /** HWND 已是胶囊窗口后，舞台回到 (0, 0)。 */
  pinAfterHwnd: { x: number; y: number; width: number; height: number };
  /** 展开时发生过平移，收起轮廓要落到 home 相对位置。 */
  returnsHome: boolean;
}

/**
 * 收起结束帧的算法和时序假设：
 * 可见轮廓在大窗口里已经是目标胶囊（回位时在 home 相对矩形，无平移时在左上）。
 * HWND 只在 CSS 之后改一次，直接收到胶囊外框，过程中不逐帧改 HWND。
 * 回位时，在 HWND 离开看板原点之前，绝不能把舞台先接到 (0, 0)，否则会先缩在看板左上再跳到贴边胶囊。
 * 按大窗口计算的 clip-path 在缩 HWND 前必须撤掉，否则 inset 按旧宽高会把新窗口裁空。
 */
export function collapseEndCommit(
  board: WindowGeometry,
  chip: { x: number; y: number; width: number; height: number },
  scale: number,
): CollapseEndCommit {
  const visual = cssMorph(board, chip, scale);
  const endContour = morphVisibleRect(visual, 0);
  const preview = { width: chip.width, height: chip.height };
  const returnsHome = Math.abs(visual.x) > 0.5 || Math.abs(visual.y) > 0.5;
  return {
    endContour,
    preview,
    pinInBoard: {
      x: endContour.x,
      y: endContour.y,
      width: preview.width,
      height: preview.height,
    },
    hwnd: { x: chip.x, y: chip.y, width: chip.width, height: chip.height },
    hwndPhysical: collapseCssEndScreenRect(board, chip, scale),
    pinAfterHwnd: { x: 0, y: 0, width: preview.width, height: preview.height },
    returnsHome,
  };
}

/**
 * 收起结束时的 HWND：动画过程中不改窗口，结束后一次收到真正胶囊外框。
 * 不再先平移一块仍是看板大小的窗口（那会逼着舞台先接到 (0, 0)，在右边半胶囊上就是先抖再跳）。
 */
export function collapseHwndSequence(
  board: WindowGeometry,
  chip: { x: number; y: number; width: number; height: number },
  scale: number,
): { reanchor: WindowGeometry | null; shrink: WindowGeometry } {
  const commit = collapseEndCommit(board, chip, scale);
  return { reanchor: null, shrink: commit.hwnd };
}

/** 大窗口内胶囊的屏幕坐标（窗口位置为物理像素，偏移为 CSS 像素）。 */
export function chipScreenFromWindow(
  window: { x: number; y: number },
  offset: { x: number; y: number },
  scale: number,
): { x: number; y: number } {
  const factor = positiveScale(scale);
  return { x: window.x + offset.x * factor, y: window.y + offset.y * factor };
}

/** 要让胶囊落在给定屏幕坐标、且保持窗口内偏移时，窗口应在的原点。 */
export function windowOriginForChip(
  chip: { x: number; y: number },
  offset: { x: number; y: number },
  scale: number,
): { x: number; y: number } {
  const factor = positiveScale(scale);
  return { x: chip.x - offset.x * factor, y: chip.y - offset.y * factor };
}

export function easeOutCubic(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return 1 - (1 - u) ** 3;
}

/**
 * 对称加减速。收起必须用这个，而不是 easeOutCubic：
 * easeOutCubic(0.7)≈0.973，时钟走了 70% 时轮廓已经几乎贴到胶囊，
 * 余下约 80ms 只剩几个像素的蠕动，人眼就是「先缩到一定程度，再整体微移收缩」。
 * 本曲线在 raw=0.5 时进度正好一半，后 30% 时间仍有约 22% 行程。
 */
export function easeInOutCubic(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  if (u < 0.5) return 4 * u * u * u;
  return 1 - ((-2 * u + 2) ** 3) / 2;
}

/** 方案原型批准的展开/收起曲线：一段呼吸，不是急停或先停再冲。 */
export const MORPH_EASING = "cubic-bezier(0.45, 0.05, 0.2, 1)";

function bezierCoord(t: number, a: number, b: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * t * a + 3 * mt * t * t * b + t * t * t;
}

function bezierDeriv(t: number, a: number, b: number): number {
  const mt = 1 - t;
  return 3 * mt * mt * a + 6 * mt * t * (b - a) + 3 * t * t * (1 - b);
}

/**
 * cubic-bezier(0.45, 0.05, 0.2, 1) 在时钟 raw 上的进度。
 * 展开和收起用同一条曲线。
 */
export function morphEase(raw: number): number {
  const x = Math.min(1, Math.max(0, raw));
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const x1 = 0.45;
  const y1 = 0.05;
  const x2 = 0.2;
  const y2 = 1;
  let t = x;
  for (let i = 0; i < 10; i += 1) {
    const current = bezierCoord(t, x1, x2);
    const deriv = bezierDeriv(t, x1, x2);
    if (Math.abs(deriv) < 1e-6) break;
    t = Math.min(1, Math.max(0, t - (current - x) / deriv));
  }
  return bezierCoord(t, y1, y2);
}

/** @deprecated 新方案展开/收起共用 morphEase；保留别名以免旧测试引用中断。 */
export function collapseEase(raw: number): number {
  return morphEase(raw);
}

export function expandEase(raw: number): number {
  return morphEase(raw);
}

/** 把时钟比例 raw∈[0,1] 换成形态进度 t（1=整块看板，0=胶囊）。曲线对两个方向相同。 */
export function morphClockToT(kind: "expand" | "collapse", raw: number): number {
  const u = Math.min(1, Math.max(0, raw));
  const eased = morphEase(u);
  return kind === "collapse" ? 1 - eased : eased;
}

/** t=0 为胶囊视觉，t=1 为完整看板。t 已是缓动后的进度。 */
export function morphChipCenter(morph: MorphVisual): { x: number; y: number } {
  const width = morph.window.width * morph.scaleX;
  const height = morph.window.height * morph.scaleY;
  return { x: morph.x + width / 2, y: morph.y + height / 2 };
}

export function morphScaleAt(morph: MorphVisual, t: number): { sx: number; sy: number } {
  const u = Math.min(1, Math.max(0, t));
  return {
    sx: morph.scaleX + (1 - morph.scaleX) * u,
    sy: morph.scaleY + (1 - morph.scaleY) * u,
  };
}

/**
 * 看板矩形线性映射到悬浮球矩形时的可见框。
 * t=0 正好是球（屏幕位置与球心不变），t=1 是整块看板；球是锚点，不是把纸面绕中心缩小后错位。
 */
export function morphVisibleRect(morph: MorphVisual, t: number): Rect {
  const u = Math.min(1, Math.max(0, t));
  const { sx, sy } = morphScaleAt(morph, t);
  return {
    x: morph.x * (1 - u),
    y: morph.y * (1 - u),
    width: morph.window.width * sx,
    height: morph.window.height * sy,
  };
}

export function morphHits(morph: MorphVisual, t: number, cssX: number, cssY: number): boolean {
  const rect = morphVisibleRect(morph, t);
  return (
    cssX >= rect.x &&
    cssX < rect.x + rect.width &&
    cssY >= rect.y &&
    cssY < rect.y + rect.height
  );
}

/** 可见矩形换成屏幕物理像素，供命中测试使用。 */
export function morphHitScreenRect(morph: MorphVisual, t: number, scale: number): Rect {
  const factor = positiveScale(scale);
  const rect = morphVisibleRect(morph, t);
  return {
    x: Math.round(morph.window.x + rect.x * factor),
    y: Math.round(morph.window.y + rect.y * factor),
    width: Math.max(1, Math.round(rect.width * factor)),
    height: Math.max(1, Math.round(rect.height * factor)),
  };
}

/**
 * CSS 收起结束帧（t=0，胶囊视觉）的可见轮廓，屏幕物理像素。
 * 注意：本文件的形态进度 t=1 是完整看板，t=0 才是收起结束。
 */
export function collapseCssEndScreenRect(
  board: WindowGeometry,
  chip: { x: number; y: number; width: number; height: number },
  scale: number,
): Rect {
  return morphHitScreenRect(cssMorph(board, chip, scale), 0, scale);
}

/**
 * 收起后 HWND 外框，屏幕物理像素。必须与 collapseCssEndScreenRect 相等，
 * 这样缩窗只裁掉已经透明的外圈，可见胶囊的屏幕位置和尺寸都不再变。
 */
export function collapseHwndPhysicalRect(
  chip: { x: number; y: number; width: number; height: number },
  scale: number,
): Rect {
  const factor = positiveScale(scale);
  return {
    x: Math.round(chip.x),
    y: Math.round(chip.y),
    width: Math.max(1, Math.round(chip.width * factor)),
    height: Math.max(1, Math.round(chip.height * factor)),
  };
}

/** 看板圆角，收起裁切从这里过渡到胶囊轮廓。 */
export const BOARD_CORNER_RADIUS = 18;

export interface CornerRadii {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 贴边半胶囊或自由胶囊在视觉像素里的四角半径。 */
export function dockCornerRadii(_dock: ChipDock, pill: number): CornerRadii {
  // 悬浮球始终正圆；贴边也不再削成平边半胶囊（那是抖动来源之一）。
  const p = Math.max(0, pill);
  return { topLeft: p, topRight: p, bottomRight: p, bottomLeft: p };
}

/**
 * 收起时看板内容的不透明度。t=1 为完整看板，t=0 为胶囊。
 * 在轮廓还没收到胶囊前就把内容（含虚线新增卡所在网格）淡出，避免缩小后仍能看清虚线框。
 */
/** 纸面与看板内容随形态进度淡入淡出，和胶囊交叉，不再分段切尾。 */
export function morphBoardOpacity(t: number): number {
  return Math.min(1, Math.max(0, t));
}

export function morphAddCardOpacity(t: number): number {
  return morphBoardOpacity(t);
}

export function morphChipOpacity(t: number): number {
  return 1 - morphBoardOpacity(t);
}

export function morphSurfaceOpacity(t: number): number {
  return morphBoardOpacity(t);
}

/** 可见轮廓的圆角（视觉 CSS 像素）：从看板 18px 过渡到胶囊/半胶囊。 */
export function morphClipRadii(morph: MorphVisual, t: number, dock: ChipDock = null): CornerRadii {
  const u = clamp01(t);
  const chipW = morph.window.width * morph.scaleX;
  const chipH = morph.window.height * morph.scaleY;
  const pill = Math.min(chipW, chipH) / 2;
  const end = dockCornerRadii(dock, pill);
  return {
    topLeft: lerp(end.topLeft, BOARD_CORNER_RADIUS, u),
    topRight: lerp(end.topRight, BOARD_CORNER_RADIUS, u),
    bottomRight: lerp(end.bottomRight, BOARD_CORNER_RADIUS, u),
    bottomLeft: lerp(end.bottomLeft, BOARD_CORNER_RADIUS, u),
  };
}

/** 用 clip-path 按可见矩形裁出轮廓，作用在未缩放的 shell 上，避免圆角被非均匀 scale 拉变形。 */
export function morphClipPath(morph: MorphVisual, t: number, dock: ChipDock = null): string {
  const rect = morphVisibleRect(morph, t);
  const radii = morphClipRadii(morph, t, dock);
  const top = Math.max(0, rect.y);
  const left = Math.max(0, rect.x);
  const right = Math.max(0, morph.window.width - (rect.x + rect.width));
  const bottom = Math.max(0, morph.window.height - (rect.y + rect.height));
  return `inset(${top}px ${right}px ${bottom}px ${left}px round ${radii.topLeft}px ${radii.topRight}px ${radii.bottomRight}px ${radii.bottomLeft}px)`;
}

/**
 * #app / #surface 局部坐标里的 clip。舞台 translate 已经把 #app 原点
 * 对到可见框左上，所以这里只按可见宽高从 (0,0) inset，切掉纸面多出来的
 * 奶油底。不能复用 morphClipPath：那条 inset 含 shell 平移，套到带着
 * 反缩放的 #app 上会把可见区裁空。
 */
export function morphAppClipPath(morph: MorphVisual, t: number, dock: ChipDock = null): string {
  const rect = morphVisibleRect(morph, t);
  const radii = morphClipRadii(morph, t, dock);
  const right = Math.max(0, morph.window.width - rect.width);
  const bottom = Math.max(0, morph.window.height - rect.height);
  return `inset(0px ${right}px ${bottom}px 0px round ${radii.topLeft}px ${radii.topRight}px ${radii.bottomRight}px ${radii.bottomLeft}px)`;
}
