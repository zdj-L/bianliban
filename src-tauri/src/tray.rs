use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub fn install(app: &AppHandle) -> Result<(), String> {
    let show = MenuItem::with_id(app, "show", "显示便利板", true, None::<&str>)
        .map_err(|err| format!("无法创建托盘菜单：{err}"))?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)
        .map_err(|err| format!("无法创建托盘菜单：{err}"))?;
    let menu = Menu::with_items(app, &[&show, &quit])
        .map_err(|err| format!("无法创建托盘菜单：{err}"))?;
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| "缺少应用图标，无法创建托盘图标。".to_string())?;

    TrayIconBuilder::with_id("tray")
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("便利板")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => crate::commands::restore_main(app),
            "quit" => crate::request_exit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::commands::toggle_main(tray.app_handle());
            }
        })
        .build(app)
        .map_err(|err| format!("无法创建托盘图标：{err}"))?;
    Ok(())
}