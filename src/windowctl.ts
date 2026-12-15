import { invoke } from "@tauri-apps/api/core";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { availableMonitors, getCurrentWindow, primaryMonitor, type Monitor } from "@tauri-apps/api/window";
import { saveWindow } from "./api";
import {
  CHIP_HEIGHT,
  CHIP_WIDTH,
  MIN_HEIGHT,
  MIN_WIDTH,
  clampToWorkArea,
  chipScreenFromWindow,
  collapseEndCommit,
  collapseTarget,
  cssMorph,
  expandPlacement,
  morphHitScreenRect,
  morphHwndOps,
  placeChip,
  layoutFromSaved,
  resolveLayout,
  sameWindowGeometry,
  windowHoldsChip,
  windowOriginForChip,
  type ChipPlacement,
  type MorphVisual,
  type ScreenInfo,
  type WindowGeometry,
  type WindowLayout,
} from "./geometry";
import {
  afterElementBoxChange,
  applyMorphFrame,
  clearMorphTransform,
  clearShellClip,
  endCollapsePreview,
  fillPinnedChip,
  nextFrame,
  pinBoardClip,
  playCssMorph,
  prepareCollapsePreview,
  prepareExpandOverlay,
} from "./morph";
import type { SavedWindow } from "./types";
import { chipMenuOpen, setChipDock, setChipMenu, setCollapsed } from "./view";

/** 悬浮球下方展开「退出」菜单时的窗口高度。 */
const CHIP_MENU_HEIGHT = 96;

let layout: WindowLayout = {
  board: { x: 80, y: 80, width: MIN_WIDTH, height: MIN_HEIGHT },
  chip: null,
  collapsed: false,
};
let applying = false;
let menuLift = 0;
/** 展开时的胶囊屏幕坐标。收起回到这里；看板被拖走时随胶囊在窗口内的锚点一起更新。 */
let homeChip: { x: number; y: number } | null = null;
/** 本次展开落定后的看板原点，仅用于察觉用户是否拖动了展开的窗口。 */
let expandAnchor: { x: number; y: number } | null = null;
/** 胶囊相对当前看板窗口的 CSS 偏移和尺寸。拖动看板时用它更新 homeChip，而不是把左上角当成胶囊。 */
let chipAnchor: { x: number; y: number; width: number; height: number } | null = null;
/** 收起后窗口仍为看板大小时，胶囊在窗口内的 CSS 偏移和尺寸。冷启动的紧凑胶囊窗口则为 null。 */
let chipPin: { x: number; y: number; width: number; height: number } | null = null;

export function isCollapsed(): boolean {
  return layout.collapsed;
}

export async function placeWindow(saved: SavedWindow | null): Promise<void> {
  const screens = await loadScreens();
  layout = resolveLayout(layoutFromSaved(saved), screens);
  await applyLayout();
}

export async function collapseWindow(): Promise<void> {
  if (layout.collapsed) return;
  // Do not await an extra readGeometry here — applyCollapse fetches once in parallel.
  await applyLayout("collapse");
}

export async function expandWindow(): Promise<void> {
  if (!layout.collapsed) return;
  await closeChipMenu();
  const current = await readGeometry();
  const scale = (await getCurrentWindow().scaleFactor()) || 1;
  const chipPos = chipScreenPosition(current, scale);
  layout.chip = { x: chipPos.x, y: chipPos.y };
  const screens = await loadScreens();
  const chip = layout.chip;
  homeChip = { x: chip.x, y: chip.y };
  layout.board = expandPlacement(layout.board, chip, screens);
  layout.chip = chip;
  expandAnchor = { x: layout.board.x, y: layout.board.y };
  await applyLayout("expand");
}

/** 拖完胶囊后吸附贴边，并换成贴边外观。 */
export async function settleCollapsedChip(): Promise<void> {
  if (!layout.collapsed || applying) return;
  const current = await readGeometry();
  if (!current) return;
  const screens = await loadScreens();
  const scale = (await getCurrentWindow().scaleFactor()) || 1;
  const origin = chipScreenPosition(current, scale);
  const sized = chipPin ?? { x: origin.x, y: origin.y, width: current.width, height: current.height };
  const placed = placeChip({ x: origin.x, y: origin.y, width: sized.width, height: sized.height }, screens, true);
  await applyCollapsedChip(placed, current, scale);
  layout.chip = { x: placed.x, y: placed.y };
  homeChip = { x: placed.x, y: placed.y };
  await persistGeometry();
}

export async function openChipMenu(): Promise<void> {
  if (!layout.collapsed || chipMenuOpen()) return;
  const win = getCurrentWindow();
  const current = await readGeometry();
  const screens = await loadScreens();
  const scale = (await win.scaleFactor()) || 1;
  const origin = chipScreenPosition(current, scale);
  const sized = chipPin ?? { width: current?.width ?? CHIP_WIDTH, height: current?.height ?? CHIP_HEIGHT, x: origin.x, y: origin.y };
  const docked = placeChip({ x: origin.x, y: origin.y, width: sized.width, height: sized.height }, screens, false);
  const menuWidth = docked.width;
  const screen = screens.find((item) => pointOn(item, origin.x, origin.y)) ?? screens.find((item) => item.primary) ?? screens[0];
  let y = origin.y;
  menuLift = 0;
  if (screen) {
    const work = screen.work;
    const bottom = origin.y + CHIP_MENU_HEIGHT * scale;
    if (bottom > work.y + work.height) {
      const clamped = clampToWorkArea(
        { x: origin.x, y: origin.y, width: menuWidth, height: CHIP_MENU_HEIGHT },
        work,
        scale,
      );
      menuLift = origin.y - clamped.y;
      y = clamped.y;
    }
  }
  applying = true;
  try {
    setChipMenu(true);
    if (chipPin && current && windowHoldsChip(current, docked)) {
      const pin = {
        x: chipPin.x,
        y: chipPin.y - menuLift / scale,
        width: menuWidth,
        height: CHIP_MENU_HEIGHT,
      };
      fillPinnedChip(pin);
      await syncHitScreen({ x: origin.x, y, width: menuWidth, height: CHIP_MENU_HEIGHT }, scale);
    } else {
      await win.setMinSize(new LogicalSize(menuWidth, CHIP_HEIGHT));
      await setOuterGeometry({ x: origin.x, y }, menuWidth, CHIP_MENU_HEIGHT, scale);
    }
  } finally {
    applying = false;
  }
}

export async function closeChipMenu(): Promise<void> {
  if (!chipMenuOpen() && menuLift === 0) {
    setChipMenu(false);
    return;
  }
  const win = getCurrentWindow();
  const current = await readGeometry();
  const scale = (await win.scaleFactor()) || 1;
  const origin = chipScreenPosition(current, scale);
  const x = origin.x;
  const y = origin.y + menuLift;
  menuLift = 0;
  applying = true;
  try {
    setChipMenu(false);
    const docked = placeChip({ x, y, width: chipPin?.width, height: chipPin?.height }, await loadScreens(), false);
    if (chipPin && current && windowHoldsChip(current, docked)) {
      chipPin = { x: chipPin.x, y: chipPin.y, width: docked.width, height: docked.height };
      fillPinnedChip(chipPin);
      setChipDock(docked.dock);
      layout.chip = { x: docked.x, y: docked.y };
      await syncHitScreen(docked, scale);
    } else {
      await win.setMinSize(new LogicalSize(docked.width, docked.height));
      await setOuterGeometry(docked, docked.width, docked.height, scale);
      setChipDock(docked.dock);
      layout.chip = { x: docked.x, y: docked.y };
      chipPin = null;
      clearMorphTransform();
      await clearHitRegion();
    }
  } finally {
    applying = false;
  }
}

export function watchGeometry(): void {
  const win = getCurrentWindow();
  let timer = 0;
  const schedule = () => {
    if (applying) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      void persistGeometry();
    }, 200);
  };
  void win.onMoved(schedule);
  void win.onResized(schedule);
}

async function applyLayout(motion?: "expand" | "collapse"): Promise<void> {
  if (motion === "expand") {
    await applyExpand();
    return;
  }
  if (motion === "collapse") {
    await applyCollapse();
    return;
  }
  const win = getCurrentWindow();
  applying = true;
  try {
    await win.setAlwaysOnTop(true);
    setCollapsed(layout.collapsed);
    if (layout.collapsed) {
      const chip = layout.chip ?? { x: layout.board.x, y: layout.board.y };
      const screens = await loadScreens();
      const placed = placeChip(chip, screens, false);
      try {
        await win.setResizable(false);
      } catch {
        /* 权限不足时仍靠隐藏拖拽边和最小尺寸限制 */
      }
      await applyChipFrame(placed);
      layout.chip = { x: placed.x, y: placed.y };
      homeChip = { x: placed.x, y: placed.y };
    } else {
      setChipDock(null);
      homeChip = layout.chip;
      expandAnchor = { x: layout.board.x, y: layout.board.y };
      try {
        await win.setResizable(true);
      } catch {
        /* ignore */
      }
      const scale = (await win.scaleFactor()) || 1;
      await win.setMinSize(new LogicalSize(MIN_WIDTH, MIN_HEIGHT));
      await setOuterGeometry(layout.board, layout.board.width, layout.board.height, scale);
    }
  } finally {
    applying = false;
  }
  await persistGeometry();
}

async function applyExpand(): Promise<void> {
  const win = getCurrentWindow();
  const current = await readGeometry();
  const screens = await loadScreens();
  const scale = (await win.scaleFactor()) || 1;
  const chipPos = chipScreenPosition(current, scale);
  const startChip = placeChip(
    { x: chipPos.x, y: chipPos.y, width: chipPin?.width ?? current?.width ?? CHIP_WIDTH, height: chipPin?.height ?? current?.height ?? CHIP_HEIGHT },
    screens,
    false,
  );
  const target = { x: layout.board.x, y: layout.board.y, width: layout.board.width, height: layout.board.height };
  const home = { x: startChip.x, y: startChip.y };
  const visual = cssMorph(target, startChip, scale);
  applying = true;
  try {
    void win.setAlwaysOnTop(true);
    setChipDock(null);
    // Ball overlay on #shell first so HWND grow does not flash an empty board window.
    prepareExpandOverlay(visual);
    applyMorphFrame(visual, 0, startChip.dock);
    setCollapsed(false);
    // setCollapsed hides chip-wrap; remount overlay immediately.
    prepareExpandOverlay(visual);
    layout.collapsed = false;
    chipPin = null;
    const hwndOps = morphHwndOps("expand", target, startChip, current, scale);
    if (hwndOps.length > 0) {
      await win.setMinSize(new LogicalSize(1, 1));
      await setOuterGeometry(target, target.width, target.height, scale);
    }
    void syncHitRegion(visual, 0, scale);
    try {
      void win.setResizable(true);
    } catch {
      /* ignore */
    }
    // No per-frame hit-region IPC: it queued behind expand and delayed the next collapse ~600ms.
    await playCssMorph(visual, "expand", undefined, startChip.dock);
    if (layout.board.width >= MIN_WIDTH && layout.board.height >= MIN_HEIGHT) {
      await win.setMinSize(new LogicalSize(MIN_WIDTH, MIN_HEIGHT));
    }
    clearMorphTransform();
    await clearHitRegion();
    layout.chip = home;
    homeChip = home;
    chipAnchor = { x: visual.x, y: visual.y, width: startChip.width, height: startChip.height };
    expandAnchor = { x: target.x, y: target.y };
  } finally {
    applying = false;
  }
  await persistGeometry({ skipSnap: true });
}

async function applyCollapse(): Promise<void> {
  const win = getCurrentWindow();
  // One parallel IPC round-trip only. Serial readGeometry+loadScreens+scaleFactor
  // previously stacked to ~600ms of fully-open board after 「收起」.
  const [current, screens, scaleRaw] = await Promise.all([
    readGeometry(),
    loadScreens(),
    win.scaleFactor(),
  ]);
  const scale = scaleRaw || 1;
  if (current) layout.board = current;
  const from: WindowGeometry = current ?? layout.board;
  const homeFromAnchor =
    chipAnchor != null
      ? chipScreenFromWindow(from, chipAnchor, scale)
      : homeChip ?? layout.chip ?? { x: from.x, y: from.y };
  const home = { x: homeFromAnchor.x, y: homeFromAnchor.y };
  const target = collapseTarget(
    from,
    chipAnchor
      ? { x: home.x, y: home.y, width: chipAnchor.width, height: chipAnchor.height }
      : home,
    screens,
  );
  const visual = cssMorph(from, target, scale);
  applying = true;
  try {
    void win.setAlwaysOnTop(true);
    try {
      void win.setResizable(false);
    } catch {
      /* ignore */
    }
    applyMorphFrame(visual, 1, target.dock);
    setChipDock(target.dock);
    prepareCollapsePreview(visual);
    void syncHitRegion(visual, 1, scale);
    await playCssMorph(visual, "collapse", undefined, target.dock);
    // End frame is already the ball. Pin 1:1, show native cover BEFORE mode switch / HWND shrink
    // so there is never a frame with neither board nor ball.
    pinBoardClip(visual, target.dock);
    const commit = collapseEndCommit(from, target, scale);
    fillPinnedChip(commit.pinInBoard);
    try {
      await invoke("show_collapse_cover", {
        x: commit.hwndPhysical.x,
        y: commit.hwndPhysical.y,
        width: commit.hwndPhysical.width,
        height: commit.hwndPhysical.height,
      });
    } catch {
      /* cover optional */
    }
    setCollapsed(true);
    setChipDock(target.dock);
    // Keep pinned ball DOM until HWND is ball-sized; clearing overlay styles earlier
    // reintroduced blank frames under a late cover.
    layout.collapsed = true;
    layout.chip = { x: target.x, y: target.y };
    homeChip = { x: target.x, y: target.y };
    expandAnchor = null;
    chipAnchor = null;
    chipPin = commit.pinInBoard;
    void syncHitRegion(visual, 0, scale);
    clearShellClip();
    const shell = document.getElementById("shell");
    const resized = shell
      ? afterElementBoxChange(shell).then((changed) => {
          if (changed) fillPinnedChip(commit.pinAfterHwnd);
        })
      : Promise.resolve();
    try {
      await win.setMinSize(new LogicalSize(1, 1));
    } catch {
      /* ignore */
    }
    await setOuterPhysical(commit.hwndPhysical);
    fillPinnedChip(commit.pinAfterHwnd);
    chipPin = null;
    endCollapsePreview();
    await nextFrame();
    try {
      await invoke("hide_collapse_cover");
    } catch {
      /* ignore */
    }
    try {
      await win.setMinSize(new LogicalSize(target.width, target.height));
    } catch {
      /* ignore */
    }
    void resized;
    await clearHitRegion();
  } finally {
    applying = false;
  }
  await persistGeometry({ skipSnap: true });
}

async function applyChipFrame(placed: ChipPlacement): Promise<void> {
  const win = getCurrentWindow();
  setChipDock(placed.dock);
  setCollapsed(true);
  const scale = (await win.scaleFactor()) || 1;
  const current = await readGeometry();
  const already =
    current &&
    Math.abs(current.x - placed.x) <= 1 &&
    Math.abs(current.y - placed.y) <= 1 &&
    Math.abs(current.width - placed.width) <= 1 &&
    Math.abs(current.height - placed.height) <= 1;
  if (already) return;
  await win.setMinSize(new LogicalSize(placed.width, placed.height));
  await setOuterGeometry(placed, placed.width, placed.height, scale);
  chipPin = null;
  clearMorphTransform();
  await clearHitRegion();
}

function chipScreenPosition(window: WindowGeometry | null, scale: number): { x: number; y: number } {
  if (window && chipPin) {
    return chipScreenFromWindow(window, chipPin, scale);
  }
  if (window) return { x: window.x, y: window.y };
  return layout.chip ?? { x: layout.board.x, y: layout.board.y };
}

/** 收起后的大窗口里摆放胶囊：只平移窗口、不改尺寸；紧凑窗口才一次设到胶囊大小。 */
async function applyCollapsedChip(placed: ChipPlacement, current: WindowGeometry, scale: number): Promise<void> {
  if (chipPin && windowHoldsChip(current, { width: chipPin.width, height: chipPin.height })) {
    const origin = windowOriginForChip(placed, chipPin, scale);
    chipPin = { x: chipPin.x, y: chipPin.y, width: placed.width, height: placed.height };
    fillPinnedChip(chipPin);
    setChipDock(placed.dock);
    setCollapsed(true);
    const moved = !sameWindowGeometry(
      current,
      { x: origin.x, y: origin.y, width: current.width, height: current.height },
      scale,
    );
    if (moved) {
      await setOuterGeometry(origin, current.width, current.height, scale);
    }
    await syncHitScreen(placed, scale);
    return;
  }
  await applyChipFrame(placed);
}

async function syncHitScreen(
  chip: { x: number; y: number; width: number; height: number },
  scale: number,
): Promise<void> {
  try {
    await invoke("set_hit_region", {
      x: Math.round(chip.x),
      y: Math.round(chip.y),
      width: Math.max(1, Math.round(chip.width * scale)),
      height: Math.max(1, Math.round(chip.height * scale)),
    });
  } catch {
    /* ignore */
  }
}

/** 一次设定外框位置和尺寸，避免先缩后移让窗口左右晃。 */
async function setOuterGeometry(
  origin: { x: number; y: number },
  width: number,
  height: number,
  scale: number,
): Promise<void> {
  await setOuterPhysical({
    x: Math.round(origin.x),
    y: Math.round(origin.y),
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  });
}

/** 直接把已经是屏幕物理像素的框交给 SetWindowPos，不再乘一次 scale。 */
async function setOuterPhysical(rect: { x: number; y: number; width: number; height: number }): Promise<void> {
  await invoke("set_outer_geometry", {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  });
}

async function syncHitRegion(visual: MorphVisual, t: number, scale: number): Promise<void> {
  const rect = morphHitScreenRect(visual, t, scale);
  try {
    await invoke("set_hit_region", {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
  } catch {
    /* 测试环境或旧二进制可能没有这条命令 */
  }
}

async function clearHitRegion(): Promise<void> {
  try {
    await invoke("set_hit_region", { x: null, y: null, width: null, height: null });
  } catch {
    /* ignore */
  }
}

async function persistGeometry(opts?: { skipSnap?: boolean }): Promise<void> {
  if (applying) return;
  const win = getCurrentWindow();
  try {
    if (!(await win.isVisible())) return;
  } catch {
    // 没有可见性权限时仍按尺寸写入。
  }
  const geometry = await readGeometry();
  if (!geometry) return;
  if (layout.collapsed) {
    const scale = (await win.scaleFactor()) || 1;
    const screen = chipScreenPosition(geometry, scale);
    if (chipMenuOpen() || menuLift !== 0) {
      layout.chip = { x: screen.x, y: screen.y + menuLift };
    } else if (opts?.skipSnap) {
      layout.chip = { x: screen.x, y: screen.y };
      homeChip = { x: screen.x, y: screen.y };
    } else {
      const screens = await loadScreens();
      const sized = chipPin ?? { width: geometry.width, height: geometry.height, x: screen.x, y: screen.y };
      const placed = placeChip({ x: screen.x, y: screen.y, width: sized.width, height: sized.height }, screens, true);
      const same =
        Math.abs(placed.x - screen.x) <= 2 &&
        Math.abs(placed.y - screen.y) <= 2 &&
        Math.abs(placed.width - sized.width) <= 1 &&
        Math.abs(placed.height - sized.height) <= 1;
      if (!same) {
        applying = true;
        try {
          await applyCollapsedChip(placed, geometry, scale);
        } finally {
          applying = false;
        }
      } else {
        setChipDock(placed.dock);
        if (chipPin) {
          fillPinnedChip({ ...chipPin, width: placed.width, height: placed.height });
          await syncHitScreen(placed, scale);
        }
      }
      layout.chip = { x: placed.x, y: placed.y };
      homeChip = { x: placed.x, y: placed.y };
    }
  } else {
    layout.board = geometry;
    if (chipAnchor) {
      const scale = (await win.scaleFactor()) || 1;
      const screen = chipScreenFromWindow(geometry, chipAnchor, scale);
      layout.chip = { x: screen.x, y: screen.y };
      homeChip = { x: screen.x, y: screen.y };
      if (expandAnchor) expandAnchor = { x: geometry.x, y: geometry.y };
    } else if (
      expandAnchor &&
      (Math.abs(geometry.x - expandAnchor.x) > 2 || Math.abs(geometry.y - expandAnchor.y) > 2)
    ) {
      // 没有锚点时也不要把看板左上角当成胶囊。
      expandAnchor = { x: geometry.x, y: geometry.y };
    }
  }
  await saveWindow(layout);
}

async function readGeometry(): Promise<WindowGeometry | null> {
  const win = getCurrentWindow();
  const [pos, size, scale] = await Promise.all([win.outerPosition(), win.innerSize(), win.scaleFactor()]);
  const factor = scale || 1;
  if (size.width < 2 || size.height < 2) return null;
  return {
    x: pos.x,
    y: pos.y,
    width: size.width / factor,
    height: size.height / factor,
  };
}

async function loadScreens(): Promise<ScreenInfo[]> {
  const [monitors, primary] = await Promise.all([availableMonitors(), primaryMonitor()]);
  const primaryId = primary ? monitorId(primary) : "";
  return monitors.map((monitor) => {
    const id = monitorId(monitor);
    return {
      bounds: {
        x: monitor.position.x,
        y: monitor.position.y,
        width: monitor.size.width,
        height: monitor.size.height,
      },
      work: {
        x: monitor.workArea.position.x,
        y: monitor.workArea.position.y,
        width: monitor.workArea.size.width,
        height: monitor.workArea.size.height,
      },
      scale: monitor.scaleFactor || 1,
      primary: id === primaryId,
    };
  });
}

function pointOn(screen: ScreenInfo, x: number, y: number): boolean {
  return (
    x >= screen.bounds.x &&
    x < screen.bounds.x + screen.bounds.width &&
    y >= screen.bounds.y &&
    y < screen.bounds.y + screen.bounds.height
  );
}

function monitorId(monitor: Monitor): string {
  return [monitor.position.x, monitor.position.y, monitor.size.width, monitor.size.height].join(":");
}
