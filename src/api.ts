import { invoke } from "@tauri-apps/api/core";
import type { WindowLayout } from "./geometry";
import type { BoardState, Card, CaptureMonitorInfo, GrabbedImage, ImagePayload, ImportOutcome, PasteOutcome } from "./types";

export function loadBoard(): Promise<BoardState> {
  return invoke<BoardState>("get_state");
}

export function createTextCard(title: string, body: string): Promise<Card[]> {
  return invoke<Card[]>("create_text_card", { title, body });
}

export function updateTextCard(id: string, body: string): Promise<Card[]> {
  return invoke<Card[]>("update_text_card", { id, body });
}

export function renameCard(id: string, title: string): Promise<Card[]> {
  return invoke<Card[]>("rename_card", { id, title });
}

export function deleteCard(id: string): Promise<Card[]> {
  return invoke<Card[]>("delete_card", { id });
}

export function moveCardToTop(id: string): Promise<Card[]> {
  return invoke<Card[]>("move_card_to_top", { id });
}

export function importImagePaths(paths: string[]): Promise<ImportOutcome> {
  return invoke<ImportOutcome>("import_image_paths", { paths });
}

export function pasteImage(): Promise<PasteOutcome> {
  return invoke<PasteOutcome>("paste_image");
}

export function clipboardText(): Promise<string> {
  return invoke<string>("clipboard_text");
}

export function copyCard(id: string): Promise<void> {
  return invoke("copy_card", { id });
}

export function saveWindow(layout: WindowLayout): Promise<void> {
  return invoke("save_window", {
    x: layout.board.x,
    y: layout.board.y,
    width: layout.board.width,
    height: layout.board.height,
    collapsed: layout.collapsed,
    chipX: layout.chip?.x ?? null,
    chipY: layout.chip?.y ?? null,
  });
}

export function nextName(prefix: string, exceptId?: string | null): Promise<string> {
  return invoke<string>("next_name", { prefix, exceptId: exceptId ?? null });
}

export function cardImage(id: string): Promise<ImagePayload> {
  return invoke<ImagePayload>("card_image", { id });
}

export function beginCapture(): Promise<void> {
  return invoke("begin_capture");
}

export function captureMonitor(): Promise<CaptureMonitorInfo> {
  return invoke<CaptureMonitorInfo>("capture_monitor");
}

export function captureRegion(rect: { x: number; y: number; width: number; height: number }): Promise<Card[]> {
  return invoke<Card[]>("capture_region", rect);
}

/** 只抓屏，不入库。返回 PNG base64，供标注页使用。 */
export function grabRegion(rect: { x: number; y: number; width: number; height: number }): Promise<GrabbedImage> {
  return invoke<GrabbedImage>("grab_region", rect);
}

/** 把标注后的 PNG（纯 base64）存成「截图」卡片。 */
export function saveCapturedPng(pngBase64: string): Promise<Card[]> {
  return invoke<Card[]>("save_captured_png", { pngBase64 });
}

export function endCapture(): Promise<void> {
  return invoke("end_capture");
}

export function pinCard(id: string): Promise<void> {
  return invoke("pin_card", { id });
}

export function quitApp(): Promise<void> {
  return invoke("quit_app");
}
