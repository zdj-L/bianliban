//! 收起结尾 HWND 缩窗时，WebView2 会空 1–2 帧，透明窗把桌面露出来。
//! 缩窗前把已经画好的胶囊屏幕矩形 BitBlt 到一层独立的 WS_EX_LAYERED
//! 顶层窗口上，盖住最终位置，等新 HWND 里的胶囊重新画完再藏掉。
//! 不改主窗口透明，也不把收起后的 HWND 留在看板大小（t37）。

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};

use tauri::WebviewWindow;

const WS_POPUP: u32 = 0x80000000;
const WS_EX_LAYERED: u32 = 0x00080000;
const WS_EX_TRANSPARENT: u32 = 0x00000020;
const WS_EX_TOOLWINDOW: u32 = 0x00000080;
const WS_EX_NOACTIVATE: u32 = 0x08000000;
const WS_EX_TOPMOST: u32 = 0x00000008;
const SW_HIDE: i32 = 0;
const SW_SHOWNOACTIVATE: i32 = 4;
const HWND_TOPMOST: isize = -1;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_SHOWWINDOW: u32 = 0x0040;
const SRCCOPY: u32 = 0x00CC0020;
const DIB_RGB_COLORS: u32 = 0;
const ULW_ALPHA: u32 = 0x00000002;
const AC_SRC_OVER: u8 = 0x00;
const AC_SRC_ALPHA: u8 = 0x01;
const WM_NCHITTEST: u32 = 0x0084;
const HTTRANSPARENT: isize = -1;
const GWLP_HWNDPARENT: i32 = -8;

static CLASS_READY: AtomicBool = AtomicBool::new(false);
static COVER_HWND: AtomicIsize = AtomicIsize::new(0);

#[repr(C)]
struct WndClassW {
    style: u32,
    lpfn_wnd_proc: unsafe extern "system" fn(*mut std::ffi::c_void, u32, usize, isize) -> isize,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: *mut std::ffi::c_void,
    h_icon: *mut std::ffi::c_void,
    h_cursor: *mut std::ffi::c_void,
    hbr_background: *mut std::ffi::c_void,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
}

#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
struct Size {
    cx: i32,
    cy: i32,
}

#[repr(C)]
struct BlendFunction {
    blend_op: u8,
    blend_flags: u8,
    source_constant_alpha: u8,
    alpha_format: u8,
}

#[repr(C)]
struct BitmapInfoHeader {
    bi_size: u32,
    bi_width: i32,
    bi_height: i32,
    bi_planes: u16,
    bi_bit_count: u16,
    bi_compression: u32,
    bi_size_image: u32,
    bi_x_pels_per_meter: i32,
    bi_y_pels_per_meter: i32,
    bi_clr_used: u32,
    bi_clr_important: u32,
}

#[repr(C)]
struct BitmapInfo {
    bmi_header: BitmapInfoHeader,
    bmi_colors: u32,
}

#[link(name = "user32")]
unsafe extern "system" {
    fn CreateWindowExW(
        ex: u32,
        class: *const u16,
        name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: *mut std::ffi::c_void,
        menu: *mut std::ffi::c_void,
        instance: *mut std::ffi::c_void,
        param: *mut std::ffi::c_void,
    ) -> *mut std::ffi::c_void;
    fn RegisterClassW(wnd: *const WndClassW) -> u16;
    fn DefWindowProcW(hwnd: *mut std::ffi::c_void, msg: u32, wp: usize, lp: isize) -> isize;
    fn ShowWindow(hwnd: *mut std::ffi::c_void, cmd: i32) -> i32;
    fn SetWindowPos(
        hwnd: *mut std::ffi::c_void,
        after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    ) -> i32;
    fn GetDC(hwnd: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    fn ReleaseDC(hwnd: *mut std::ffi::c_void, hdc: *mut std::ffi::c_void) -> i32;
    fn UpdateLayeredWindow(
        hwnd: *mut std::ffi::c_void,
        hdc_dst: *mut std::ffi::c_void,
        ppt_dst: *const Point,
        psize: *const Size,
        hdc_src: *mut std::ffi::c_void,
        ppt_src: *const Point,
        cr_key: u32,
        pblend: *const BlendFunction,
        flags: u32,
    ) -> i32;
    fn SetWindowLongPtrW(hwnd: *mut std::ffi::c_void, index: i32, value: isize) -> isize;
    fn GetWindowThreadProcessId(hwnd: *mut std::ffi::c_void, pid: *mut u32) -> u32;
}

#[link(name = "gdi32")]
unsafe extern "system" {
    fn CreateCompatibleDC(hdc: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    fn CreateDIBSection(
        hdc: *mut std::ffi::c_void,
        bmi: *const BitmapInfo,
        usage: u32,
        bits: *mut *mut std::ffi::c_void,
        section: *mut std::ffi::c_void,
        offset: u32,
    ) -> *mut std::ffi::c_void;
    fn SelectObject(hdc: *mut std::ffi::c_void, obj: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
    fn BitBlt(
        dst: *mut std::ffi::c_void,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        src: *mut std::ffi::c_void,
        sx: i32,
        sy: i32,
        rop: u32,
    ) -> i32;
    fn DeleteDC(hdc: *mut std::ffi::c_void) -> i32;
    fn DeleteObject(obj: *mut std::ffi::c_void) -> i32;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleHandleW(name: *const u16) -> *mut std::ffi::c_void;
    fn GetCurrentThreadId() -> u32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe extern "system" fn cover_wnd_proc(
    hwnd: *mut std::ffi::c_void,
    msg: u32,
    wp: usize,
    lp: isize,
) -> isize {
    if msg == WM_NCHITTEST {
        return HTTRANSPARENT;
    }
    DefWindowProcW(hwnd, msg, wp, lp)
}

fn ensure_class() -> Result<(), String> {
    if CLASS_READY.load(Ordering::SeqCst) {
        return Ok(());
    }
    let class = wide("BianlibanCollapseCover");
    let instance = unsafe { GetModuleHandleW(std::ptr::null()) };
    let wnd = WndClassW {
        style: 0,
        lpfn_wnd_proc: cover_wnd_proc,
        cb_cls_extra: 0,
        cb_wnd_extra: 0,
        h_instance: instance,
        h_icon: std::ptr::null_mut(),
        h_cursor: std::ptr::null_mut(),
        hbr_background: std::ptr::null_mut(),
        lpsz_menu_name: std::ptr::null(),
        lpsz_class_name: class.as_ptr(),
    };
    let atom = unsafe { RegisterClassW(&wnd) };
    if atom == 0 {
        // 可能已经注册过（热重载）。仍然可以使用这个类名。
        eprintln!("[便利板] collapse cover RegisterClassW atom=0, reuse class");
    }
    CLASS_READY.store(true, Ordering::SeqCst);
    Ok(())
}

fn cover_handle() -> *mut std::ffi::c_void {
    COVER_HWND.load(Ordering::SeqCst) as *mut std::ffi::c_void
}

fn ensure_cover() -> Result<*mut std::ffi::c_void, String> {
    let existing = cover_handle();
    if !existing.is_null() {
        return Ok(existing);
    }
    ensure_class()?;
    let class = wide("BianlibanCollapseCover");
    let title = wide("");
    let instance = unsafe { GetModuleHandleW(std::ptr::null()) };
    let ex = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT;
    let hwnd = unsafe {
        CreateWindowExW(
            ex,
            class.as_ptr(),
            title.as_ptr(),
            WS_POPUP,
            0,
            0,
            1,
            1,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null_mut(),
        )
    };
    if hwnd.is_null() {
        return Err("无法创建收起盖窗".into());
    }
    COVER_HWND.store(hwnd as isize, Ordering::SeqCst);
    eprintln!("[便利板] collapse cover created hwnd={hwnd:?}");
    Ok(hwnd)
}

unsafe fn blit_and_show(hwnd: *mut std::ffi::c_void, x: i32, y: i32, width: i32, height: i32) -> Result<(), String> {
    if width <= 0 || height <= 0 {
        return Err("收起盖尺寸无效".into());
    }
    let hdc_screen = GetDC(std::ptr::null_mut());
    if hdc_screen.is_null() {
        return Err("无法取得屏幕 DC".into());
    }
    let hdc_mem = CreateCompatibleDC(hdc_screen);
    if hdc_mem.is_null() {
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
        return Err("无法创建兼容 DC".into());
    }
    let info = BitmapInfo {
        bmi_header: BitmapInfoHeader {
            bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
            bi_width: width,
            bi_height: -height,
            bi_planes: 1,
            bi_bit_count: 32,
            bi_compression: 0,
            bi_size_image: 0,
            bi_x_pels_per_meter: 0,
            bi_y_pels_per_meter: 0,
            bi_clr_used: 0,
            bi_clr_important: 0,
        },
        bmi_colors: 0,
    };
    let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
    let dib = CreateDIBSection(hdc_mem, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
    if dib.is_null() || bits.is_null() {
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
        return Err("无法创建收起盖位图".into());
    }
    let old = SelectObject(hdc_mem, dib);
    let ok = BitBlt(hdc_mem, 0, 0, width, height, hdc_screen, x, y, SRCCOPY);
    if ok == 0 {
        SelectObject(hdc_mem, old);
        DeleteObject(dib);
        DeleteDC(hdc_mem);
        ReleaseDC(std::ptr::null_mut(), hdc_screen);
        return Err("BitBlt 胶囊失败".into());
    }
    // BitBlt 常把 alpha 置 0；UpdateLayeredWindow + AC_SRC_ALPHA 会整窗透明。
    let n = (width as usize).saturating_mul(height as usize);
    let px = std::slice::from_raw_parts_mut(bits as *mut u32, n);
    for pixel in px {
        *pixel |= 0xFF00_0000;
    }
    let dst = Point { x, y };
    let size = Size { cx: width, cy: height };
    let src = Point { x: 0, y: 0 };
    let blend = BlendFunction {
        blend_op: AC_SRC_OVER,
        blend_flags: 0,
        source_constant_alpha: 255,
        alpha_format: AC_SRC_ALPHA,
    };
    let layered = UpdateLayeredWindow(
        hwnd,
        std::ptr::null_mut(),
        &dst,
        &size,
        hdc_mem,
        &src,
        0,
        &blend,
        ULW_ALPHA,
    );
    SelectObject(hdc_mem, old);
    DeleteObject(dib);
    DeleteDC(hdc_mem);
    ReleaseDC(std::ptr::null_mut(), hdc_screen);
    if layered == 0 {
        return Err("UpdateLayeredWindow 失败".into());
    }
    SetWindowPos(
        hwnd,
        HWND_TOPMOST,
        x,
        y,
        width,
        height,
        SWP_NOACTIVATE | SWP_SHOWWINDOW,
    );
    ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    Ok(())
}

fn run_on_main<T: Send + 'static>(
    window: &WebviewWindow,
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    let owner = match window.hwnd() {
        Ok(h) => unsafe { GetWindowThreadProcessId(h.0 as *mut std::ffi::c_void, std::ptr::null_mut()) },
        Err(_) => 0,
    };
    let current = unsafe { GetCurrentThreadId() };
    if owner == 0 || owner == current {
        return Ok(f());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(f());
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_millis(300))
        .map_err(|_| "主线程执行收起盖超时".into())
}

/// 在主窗口还没缩之前，把最终胶囊矩形钉到盖窗上。
pub fn show_cover(window: &WebviewWindow, x: i32, y: i32, width: i32, height: i32) -> Result<(), String> {
    let window = window.clone();
    run_on_main(&window, move || {
        let hwnd = ensure_cover()?;
        // 尽量不要成为主窗口的子窗，否则会跟主窗口一起被裁。
        let _ = unsafe { SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0) };
        unsafe { blit_and_show(hwnd, x, y, width, height) }?;
        eprintln!("[便利板] collapse cover shown at ({x},{y}) {width}x{height}");
        Ok(())
    })?
}

pub fn hide_cover() {
    let hwnd = cover_handle();
    if hwnd.is_null() {
        return;
    }
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
    }
    eprintln!("[便利板] collapse cover hidden");
}

pub fn precreate() {
    match ensure_cover() {
        Ok(_) => eprintln!("[便利板] collapse cover precreated"),
        Err(err) => eprintln!("[便利板] collapse cover precreate failed: {err}"),
    }
}
