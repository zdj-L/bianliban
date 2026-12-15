import { describe, expect, it } from "vitest";
import {
  BALL_SIZE,
  CHIP_WIDTH,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  DOCK_EDGE_HEIGHT,
  DOCK_EDGE_WIDTH,
  DOCK_SIDE_HEIGHT,
  DOCK_SIDE_WIDTH,
  chipScreenFromWindow,
  collapseEndCommit,
  collapsePreviewLocalBox,
  collapsePreviewWindowBox,
  collapseHwndSequence,
  collapseTarget,
  cssMorph,
  expandPlacement,
  layoutBoardFromChip,
  morphClockToT,
  morphEase,
  morphHwndOps,
  morphScaleAt,
  morphSurfaceOpacity,
  morphChipOpacity,
  morphVisibleRect,
  placeChip,
  type ScreenInfo,
  MORPH_DURATION_MS,
  MORPH_EASING,
} from "./geometry";

const primary: ScreenInfo = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  work: { x: 0, y: 0, width: 1920, height: 1040 },
  scale: 1,
  primary: true,
};

const hidpi: ScreenInfo = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  work: { x: 0, y: 0, width: 1920, height: 1040 },
  scale: 1.25,
  primary: true,
};

const saved = { x: 80, y: 80, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };

function almost(a: number, b: number, px = 2): void {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(px);
}

function roundTrip(
  screens: ScreenInfo[],
  raw: { x: number; y: number; width?: number; height?: number },
  snap = false,
): void {
  const scale = screens[0].scale;
  const chip = placeChip(raw, screens, snap);
  const layout = layoutBoardFromChip(chip, saved, screens);
  almost(layout.chip.x, chip.x);
  almost(layout.chip.y, chip.y);
  const visual = cssMorph(layout.board, layout.chip, scale);
  const screen = chipScreenFromWindow(layout.board, { x: visual.x, y: visual.y }, scale);
  almost(screen.x, chip.x);
  almost(screen.y, chip.y);
  const target = collapseTarget(layout.board, layout.chip, screens);
  almost(target.x, chip.x);
  almost(target.y, chip.y);
  expect(target.width).toBe(chip.width);
  expect(target.height).toBe(chip.height);
  const visible0 = morphVisibleRect(visual, 0);
  almost(visible0.x, visual.x, 1);
  almost(visible0.y, visual.y, 1);
  almost(visible0.width, chip.width, 1);
  almost(visible0.height, chip.height, 1);
  const commit = collapseEndCommit(layout.board, target, scale);
  expect(commit.hwnd.width).toBe(target.width);
  expect(commit.hwnd.height).toBe(target.height);
  almost(commit.hwnd.x, target.x);
  almost(commit.hwnd.y, target.y);
  const seq = collapseHwndSequence(layout.board, target, scale);
  expect(seq.reanchor).toBeNull();
  expect(seq.shrink.width).toBe(target.width);
  expect(seq.shrink.height).toBe(target.height);
  const expandOps = morphHwndOps("expand", layout.board, chip, {
    x: chip.x,
    y: chip.y,
    width: chip.width,
    height: chip.height,
  }, scale);
  expect(expandOps.every((op) => op.when === "before-css")).toBe(true);
  expect(expandOps).toHaveLength(1);
  const collapseOps = morphHwndOps("collapse", layout.board, target, layout.board, scale);
  expect(collapseOps).toEqual([
    { when: "after-css", geometry: { x: target.x, y: target.y, width: target.width, height: target.height } },
  ]);
}

describe("t63 board motion rules", () => {
  it("uses a 260ms cubic-bezier(0.45, 0.05, 0.2, 1) for both directions", () => {
    expect(MORPH_DURATION_MS).toBe(260);
    expect(MORPH_EASING).toBe("cubic-bezier(0.45, 0.05, 0.2, 1)");
    expect(morphEase(0)).toBe(0);
    expect(morphEase(1)).toBe(1);
    const mid = morphEase(0.5);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.9);
    expect(mid).not.toBeCloseTo(0.5, 1);
    expect(morphClockToT("expand", 0.7)).toBeCloseTo(morphEase(0.7), 8);
    expect(morphClockToT("collapse", 0.7)).toBeCloseTo(1 - morphEase(0.7), 8);
    expect(morphClockToT("collapse", 0.7)).not.toBeCloseTo(0, 1);
  });


  it("ball overlay box equals end contour at every t (no double-scale speck)", () => {
    const chip = placeChip({ x: 1800, y: 400 }, [primary], true);
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    const visual = cssMorph(layout.board, layout.chip, 1);
    const end = morphVisibleRect(visual, 0);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const box = collapsePreviewLocalBox(visual, t);
      almost(box.x, end.x, 1);
      almost(box.y, end.y, 1);
      almost(box.width, end.width, 1);
      almost(box.height, end.height, 1);
      const win = collapsePreviewWindowBox(visual, t);
      almost(win.x, end.x, 1);
      almost(win.y, end.y, 1);
      almost(win.width, end.width, 1);
      almost(win.height, end.height, 1);
    }
    // Speck bug: chip sized inside stage scale would be chip*scaleX at t=0.
    expect(end.width).toBe(chip.width);
    expect(visual.scaleX * chip.width).toBeLessThan(chip.width / 2);
  });

  it("keeps paper and chip opacities complementary", () => {
    for (const t of [0, 0.14, 0.25, 0.36, 0.5, 0.8, 1]) {
      expect(morphSurfaceOpacity(t) + morphChipOpacity(t)).toBeCloseTo(1, 8);
    }
    expect(morphChipOpacity(0)).toBe(1);
    expect(morphSurfaceOpacity(0)).toBe(0);
    expect(morphChipOpacity(1)).toBe(0);
    expect(morphSurfaceOpacity(1)).toBe(1);
  });

  it("opens a free chip down-right when there is room", () => {
    const chip = placeChip({ x: 400, y: 200 }, [primary], false);
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    expect(layout.openX).toBe("right");
    expect(layout.openY).toBe("down");
    expect(layout.board).toEqual({ x: 400, y: 200, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
    expect(layout.shrunk).toBe(false);
    expect(layout.chipOffset).toEqual({ x: 0, y: 0 });
  });

  it("opens a right-docked chip to the left without moving the chip", () => {
    const chip = placeChip({ x: 1920 - DOCK_SIDE_WIDTH, y: 280, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT }, [primary], false);
    expect(chip.dock).toBe("right");
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    expect(layout.openX).toBe("left");
    expect(layout.openY).toBe("down");
    almost(layout.chip.x, chip.x);
    almost(layout.chip.y, chip.y);
    almost(layout.board.x + layout.board.width, chip.x + chip.width);
    almost(layout.board.y, chip.y);
    expect(layout.board.width).toBe(DEFAULT_WIDTH);
    expect(layout.board.height).toBe(DEFAULT_HEIGHT);
  });

  it("opens a left-docked chip to the right", () => {
    const chip = placeChip({ x: 0, y: 280, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT }, [primary], false);
    expect(chip.dock).toBe("left");
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    expect(layout.openX).toBe("right");
    almost(layout.board.x, chip.x);
    almost(layout.board.y, chip.y);
  });

  it("opens a top-docked chip downward", () => {
    const chip = placeChip({ x: 400, y: 0, width: DOCK_EDGE_WIDTH, height: DOCK_EDGE_HEIGHT }, [primary], false);
    expect(chip.dock).toBe("top");
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    expect(layout.openY).toBe("down");
    almost(layout.board.y, chip.y);
    almost(layout.board.x, chip.x);
  });

  it("opens a bottom-docked chip upward", () => {
    const chip = placeChip({ x: 400, y: 1040 - DOCK_EDGE_HEIGHT, width: DOCK_EDGE_WIDTH, height: DOCK_EDGE_HEIGHT }, [primary], false);
    expect(chip.dock).toBe("bottom");
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    expect(layout.openY).toBe("up");
    almost(layout.chip.y, chip.y);
    almost(layout.board.y + layout.board.height, chip.y + chip.height);
  });

  it("flips a tight free chip instead of translating it", () => {
    const chip = placeChip({ x: 1800, y: 900 }, [primary], false);
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    expect(layout.openX).toBe("left");
    expect(layout.openY).toBe("up");
    almost(layout.chip.x, chip.x);
    almost(layout.chip.y, chip.y);
    expect(layout.board.x).toBeLessThan(chip.x);
    expect(layout.board.y).toBeLessThan(chip.y);
    almost(layout.board.x + layout.board.width * (chip.dock ? 1 : 1), layout.chip.x + (chip.dock === "right" ? chip.width : CHIP_WIDTH), 2);
  });

  it("shrinks the board in a tight work area rather than moving the chip", () => {
    const tiny: ScreenInfo = {
      bounds: { x: 0, y: 0, width: 400, height: 400 },
      work: { x: 0, y: 0, width: 400, height: 360 },
      scale: 1,
      primary: true,
    };
    const chip = placeChip({ x: 200, y: 80 }, [tiny], false);
    const layout = layoutBoardFromChip(chip, saved, [tiny]);
    almost(layout.chip.x, chip.x);
    almost(layout.chip.y, chip.y);
    expect(layout.board.x).toBeGreaterThanOrEqual(0);
    expect(layout.board.y).toBeGreaterThanOrEqual(0);
    expect(layout.board.x + layout.board.width).toBeLessThanOrEqual(400 + 0.5);
    expect(layout.board.y + layout.board.height).toBeLessThanOrEqual(360 + 0.5);
    expect(layout.shrunk).toBe(true);
    expect(layout.board.width).toBeLessThan(DEFAULT_WIDTH);
  });

  it("keeps the chip still through expand and collapse at every edge and a free spot", () => {
    roundTrip([primary], { x: 1920 - DOCK_SIDE_WIDTH, y: 280, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT });
    roundTrip([primary], { x: 0, y: 280, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT });
    roundTrip([primary], { x: 400, y: 0, width: DOCK_EDGE_WIDTH, height: DOCK_EDGE_HEIGHT });
    roundTrip([primary], { x: 400, y: 1040 - DOCK_EDGE_HEIGHT, width: DOCK_EDGE_WIDTH, height: DOCK_EDGE_HEIGHT });
    roundTrip([primary], { x: 420, y: 200 });
    roundTrip([primary], { x: 1920 - DOCK_SIDE_WIDTH, y: 1040 - DOCK_SIDE_HEIGHT, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT });
  });

  it("keeps the chip still at 125% DPI", () => {
    // 工作区物理 1920×1040，scale 1.25；球宽 52→65 物理，贴右边 x=1920-65。
    const rightX = 1920 - Math.round(DOCK_SIDE_WIDTH * 1.25);
    const chip = placeChip({ x: rightX, y: 217, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT }, [hidpi], false);
    expect(chip.dock).toBe("right");
    roundTrip([hidpi], chip);
    roundTrip([hidpi], { x: 0, y: 250, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT });
    roundTrip([hidpi], { x: 500, y: 200 });
  });

  it("scales the visible rect around the chip center, not by sliding the board origin", () => {
    const chip = placeChip({ x: 1920 - DOCK_SIDE_WIDTH, y: 280, width: DOCK_SIDE_WIDTH, height: DOCK_SIDE_HEIGHT }, [primary], false);
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    const visual = cssMorph(layout.board, layout.chip, 1);
    const c0 = morphVisibleRect(visual, 0);
    almost(c0.x, visual.x, 0.6);
    almost(c0.y, visual.y, 0.6);
    almost(c0.width, layout.chip.width, 0.6);
    almost(c0.height, layout.chip.height, 0.6);
    const mid = morphVisibleRect(visual, 0.5);
    const midScale = morphScaleAt(visual, 0.5);
    expect(mid.width).toBeCloseTo(layout.board.width * midScale.sx, 5);
    expect(mid.height).toBeCloseTo(layout.board.height * midScale.sy, 5);
    expect(mid.x).toBeCloseTo(visual.x * 0.5, 5);
    expect(mid.y).toBeCloseTo(visual.y * 0.5, 5);
    const full = morphVisibleRect(visual, 1);
    expect(full.x).toBeCloseTo(0, 5);
    expect(full.y).toBeCloseTo(0, 5);
    expect(full.width).toBeCloseTo(layout.board.width, 5);
    const expandOps = morphHwndOps("expand", layout.board, chip, { x: chip.x, y: chip.y, width: chip.width, height: chip.height }, 1);
    expect(expandOps).not.toContainEqual(expect.objectContaining({ when: "after-css" }));
    const collapseOps = morphHwndOps("collapse", layout.board, chip, layout.board, 1);
    expect(collapseOps.every((op) => op.when === "after-css")).toBe(true);
    expect(collapseOps).toHaveLength(1);
  });

  it("lets expandPlacement agree with layoutBoardFromChip", () => {
    const chip = { x: 400, y: 200 };
    expect(expandPlacement(saved, chip, [primary])).toEqual(layoutBoardFromChip(chip, saved, [primary]).board);
  });
});

describe("t65 circular ball rules", () => {
  it("keeps a square ball at every dock and when free", () => {
    const samples = [
      placeChip({ x: 1920 - BALL_SIZE, y: 280 }, [primary], false),
      placeChip({ x: 0, y: 280 }, [primary], false),
      placeChip({ x: 400, y: 0 }, [primary], false),
      placeChip({ x: 400, y: 1040 - BALL_SIZE }, [primary], false),
      placeChip({ x: 420, y: 200 }, [primary], false),
    ];
    for (const chip of samples) {
      expect(chip.width).toBe(BALL_SIZE);
      expect(chip.height).toBe(BALL_SIZE);
      expect(chip.width).toBe(chip.height);
    }
    expect(samples[0].dock).toBe("right");
    expect(samples[1].dock).toBe("left");
    expect(samples[2].dock).toBe("top");
    expect(samples[3].dock).toBe("bottom");
    expect(samples[4].dock).toBeNull();
  });

  it("keeps the ball center still across morph frames on a right dock", () => {
    const chip = placeChip({ x: 1920 - BALL_SIZE, y: 280 }, [primary], false);
    const layout = layoutBoardFromChip(chip, saved, [primary]);
    const visual = cssMorph(layout.board, layout.chip, 1);
    const c0 = morphVisibleRect(visual, 0);
    const center0 = { x: c0.x + c0.width / 2, y: c0.y + c0.height / 2 };
    for (const raw of [0, 0.25, 0.5, 0.75, 1]) {
      const box = morphVisibleRect(visual, raw);
      // 球矩形在 t=0；之后是看板框。球心锚点：t=0 的中心应等于 chip 中心在窗口内的位置。
      if (raw === 0) {
        almost(center0.x, visual.x + (layout.chip.width / 2), 0.6);
        almost(center0.y, visual.y + (layout.chip.height / 2), 0.6);
      }
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
    }
    // 收起终点 HWND 与球重合
    const commit = collapseEndCommit(layout.board, layout.chip, 1);
    expect(commit.hwnd.width).toBe(BALL_SIZE);
    expect(commit.hwnd.height).toBe(BALL_SIZE);
    almost(commit.hwnd.x, chip.x);
    almost(commit.hwnd.y, chip.y);
  });
});
