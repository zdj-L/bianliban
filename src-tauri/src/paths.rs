use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub const DIR_NAME: &str = "com.bianliban.desktop";
pub const DATA_SUBDIR: &str = "data";
pub const DB_NAME: &str = "cards.db";
pub const IMAGES_DIR: &str = "images";
pub const LOCATION_NOTE: &str = "位置说明.txt";
const WRITE_PROBE: &str = ".bianliban-write-test";

/// 程序根目录下的 data 文件夹（或环境变量 BIANLIBAN_DATA_DIR 指定的位置）。
pub fn preferred_data_dir(exe_dir: &Path, override_dir: Option<&Path>) -> PathBuf {
    if let Some(dir) = override_dir {
        return dir.to_path_buf();
    }
    exe_dir.join(DATA_SUBDIR)
}

/// 旧版默认位置：Windows 为 %APPDATA%\com.bianliban.desktop。
pub fn legacy_data_dir_from(
    os: &str,
    home: Option<&Path>,
    appdata: Option<&Path>,
) -> Result<PathBuf, String> {
    if os == "windows" {
        let base = appdata.ok_or_else(|| "找不到 APPDATA".to_string())?;
        return Ok(base.join(DIR_NAME));
    }
    let home = home.ok_or_else(|| "找不到 HOME".to_string())?;
    Ok(home.join(".local").join("share").join(DIR_NAME))
}

/// 安装目录不可写时的备用位置：Windows 为 %LOCALAPPDATA%\com.bianliban.desktop。
pub fn fallback_data_dir_from(
    os: &str,
    home: Option<&Path>,
    local_appdata: Option<&Path>,
) -> Result<PathBuf, String> {
    if os == "windows" {
        let base = local_appdata.ok_or_else(|| "找不到 LOCALAPPDATA".to_string())?;
        return Ok(base.join(DIR_NAME));
    }
    legacy_data_dir_from(os, home, None)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataLocationKind {
    Preferred,
    Fallback,
    Legacy,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataDirPlan {
    pub kind: DataLocationKind,
    pub migrate_from_legacy: bool,
    pub reason: String,
}

/// 纯决策：默认优先程序根目录/data；不可写时降级并说明原因；必要时从旧 AppData 库迁移。
pub fn plan_data_dir(
    preferred_writable: bool,
    preferred_has_db: bool,
    fallback_writable: bool,
    fallback_has_db: bool,
    legacy_has_db: bool,
) -> Result<DataDirPlan, String> {
    if preferred_writable {
        if preferred_has_db {
            return Ok(DataDirPlan {
                kind: DataLocationKind::Preferred,
                migrate_from_legacy: false,
                reason: "使用程序根目录下的 data 文件夹。".into(),
            });
        }
        if legacy_has_db {
            return Ok(DataDirPlan {
                kind: DataLocationKind::Preferred,
                migrate_from_legacy: true,
                reason: "使用程序根目录下的 data 文件夹，并迁移旧版 AppData 中的卡片库。".into(),
            });
        }
        return Ok(DataDirPlan {
            kind: DataLocationKind::Preferred,
            migrate_from_legacy: false,
            reason: "使用程序根目录下的 data 文件夹。".into(),
        });
    }

    let blocked = "程序目录不可写（例如安装在 C:\\Program Files），不能把数据放在安装目录。";
    if fallback_has_db && fallback_writable {
        return Ok(DataDirPlan {
            kind: DataLocationKind::Fallback,
            migrate_from_legacy: false,
            reason: format!("{blocked} 已使用可写的用户目录。"),
        });
    }
    if legacy_has_db {
        return Ok(DataDirPlan {
            kind: DataLocationKind::Legacy,
            migrate_from_legacy: false,
            reason: format!("{blocked} 继续使用已有的旧版数据目录，以免丢卡。"),
        });
    }
    if fallback_writable {
        return Ok(DataDirPlan {
            kind: DataLocationKind::Fallback,
            migrate_from_legacy: false,
            reason: format!("{blocked} 已改用可写的用户目录存放新数据。"),
        });
    }
    Err(format!("{blocked} 也找不到可写的备用目录，无法启动。"))
}

pub fn has_database(dir: &Path) -> bool {
    dir.join(DB_NAME).is_file()
}

pub fn dir_is_writable(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(WRITE_PROBE);
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub fn migrate_legacy_data(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|err| format!("无法创建数据目录：{err}"))?;
    for name in [DB_NAME, "cards.db-wal", "cards.db-shm"] {
        let src = from.join(name);
        if src.is_file() {
            let dest = to.join(name);
            fs::copy(&src, &dest).map_err(|err| format!("无法复制 {name}：{err}"))?;
        }
    }
    let images_from = from.join(IMAGES_DIR);
    if images_from.is_dir() {
        copy_dir_all(&images_from, &to.join(IMAGES_DIR))
            .map_err(|err| format!("无法复制图片目录：{err}"))?;
    }
    Ok(())
}

fn copy_dir_all(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let dest = to.join(entry.file_name());
        let src = entry.path();
        if src.is_dir() {
            copy_dir_all(&src, &dest)?;
        } else {
            fs::copy(&src, &dest)?;
        }
    }
    Ok(())
}

pub fn write_location_note(dir: &Path, reason: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|err| format!("无法创建数据目录：{err}"))?;
    let body = format!(
        "便利板数据目录\n\n{reason}\n\n本目录存放 cards.db（卡片和窗口状态）以及 images/（图片原图和缩略图）。\n若从旧版迁移，原来的 %APPDATA%\\\\com.bianliban.desktop 文件仍会保留作为备份。\n"
    );
    fs::write(dir.join(LOCATION_NOTE), body).map_err(|err| format!("无法写入数据位置说明：{err}"))
}

pub struct PreparedDataDir {
    pub dir: PathBuf,
    pub reason: String,
    pub migrated: bool,
}

fn exe_dir() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|err| format!("找不到程序路径：{err}"))?;
    exe.parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "找不到程序所在目录。".to_string())
}

fn env_override() -> Option<PathBuf> {
    std::env::var_os("BIANLIBAN_DATA_DIR").map(PathBuf::from)
}

fn legacy_data_dir() -> Result<PathBuf, String> {
    if std::env::consts::OS == "windows" {
        let appdata = std::env::var("APPDATA").map_err(|_| "找不到 APPDATA".to_string())?;
        return legacy_data_dir_from("windows", None, Some(Path::new(&appdata)));
    }
    let home = std::env::var("HOME").map_err(|_| "找不到 HOME".to_string())?;
    legacy_data_dir_from(std::env::consts::OS, Some(Path::new(&home)), None)
}

fn fallback_data_dir() -> Result<PathBuf, String> {
    if std::env::consts::OS == "windows" {
        let local = std::env::var("LOCALAPPDATA").map_err(|_| "找不到 LOCALAPPDATA".to_string())?;
        return fallback_data_dir_from("windows", None, Some(Path::new(&local)));
    }
    let home = std::env::var("HOME").map_err(|_| "找不到 HOME".to_string())?;
    fallback_data_dir_from(std::env::consts::OS, Some(Path::new(&home)), None)
}

/// 解析并准备实际数据目录：必要时迁移旧库，写明选择原因。写失败会返回明确错误，不会悄悄丢掉卡片。
pub fn prepare_data_dir() -> Result<PreparedDataDir, String> {
    let preferred = preferred_data_dir(&exe_dir()?, env_override().as_deref());
    let legacy = legacy_data_dir()?;
    let fallback = fallback_data_dir()?;

    let preferred_writable = dir_is_writable(&preferred);
    let preferred_has_db = has_database(&preferred);
    let legacy_has_db = has_database(&legacy);
    let (fallback_writable, fallback_has_db) = if fallback == preferred {
        (preferred_writable, preferred_has_db)
    } else {
        let has_db = has_database(&fallback);
        let writable = if has_db {
            dir_is_writable(&fallback)
        } else {
            false
        };
        (writable, has_db)
    };

    // 若计划可能用到空白 fallback，再探测一次可写性，避免预先在用户目录留下空文件夹。
    let plan = match plan_data_dir(
        preferred_writable,
        preferred_has_db,
        fallback_writable,
        fallback_has_db,
        legacy_has_db,
    ) {
        Ok(plan) => plan,
        Err(err) => {
            if !fallback_writable && dir_is_writable(&fallback) {
                plan_data_dir(
                    preferred_writable,
                    preferred_has_db,
                    true,
                    fallback_has_db,
                    legacy_has_db,
                )?
            } else {
                return Err(err);
            }
        }
    };

    let dir = match plan.kind {
        DataLocationKind::Preferred => preferred,
        DataLocationKind::Fallback => fallback,
        DataLocationKind::Legacy => legacy.clone(),
    };

    if !dir_is_writable(&dir) {
        return Err(format!(
            "数据目录不可写：{}。原因：{}",
            dir.display(),
            plan.reason
        ));
    }

    let mut migrated = false;
    if plan.migrate_from_legacy {
        migrate_legacy_data(&legacy, &dir)?;
        migrated = true;
    }
    fs::create_dir_all(dir.join(IMAGES_DIR)).map_err(|err| format!("无法创建图片目录：{err}"))?;
    write_location_note(&dir, &plan.reason)?;
    eprintln!("[便利板] 数据目录：{}（{}）", dir.display(), plan.reason);
    Ok(PreparedDataDir {
        dir,
        reason: plan.reason,
        migrated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("bianliban-paths-{name}-{nanos}"))
    }

    #[test]
    fn preferred_dir_is_exe_root_data() {
        let exe = Path::new("D:/procwork/app/bianliban");
        assert_eq!(preferred_data_dir(exe, None), exe.join("data"));
    }

    #[test]
    fn preferred_dir_honors_override() {
        let exe = Path::new("D:/procwork/app/bianliban");
        let over = Path::new("E:/notes/bianliban-data");
        assert_eq!(preferred_data_dir(exe, Some(over)), over);
    }

    #[test]
    fn linux_legacy_dir_is_under_local_share() {
        let home = Path::new("/home/me");
        let dir = legacy_data_dir_from("linux", Some(home), None).unwrap();
        assert_eq!(dir, home.join(".local/share/com.bianliban.desktop"));
    }

    #[test]
    fn windows_legacy_dir_is_under_appdata() {
        let appdata = Path::new("C:/Users/me/AppData/Roaming");
        let dir = legacy_data_dir_from("windows", None, Some(appdata)).unwrap();
        assert_eq!(dir, appdata.join("com.bianliban.desktop"));
    }

    #[test]
    fn windows_fallback_dir_is_under_local_appdata() {
        let local = Path::new("C:/Users/me/AppData/Local");
        let dir = fallback_data_dir_from("windows", None, Some(local)).unwrap();
        assert_eq!(dir, local.join("com.bianliban.desktop"));
    }

    #[test]
    fn windows_without_appdata_fails() {
        assert!(legacy_data_dir_from("windows", Some(Path::new("/home/me")), None).is_err());
    }

    #[test]
    fn uses_preferred_when_writable() {
        let plan = plan_data_dir(true, false, true, false, false).unwrap();
        assert_eq!(plan.kind, DataLocationKind::Preferred);
        assert!(!plan.migrate_from_legacy);
        assert!(plan.reason.contains("程序根目录"));
    }

    #[test]
    fn migrates_legacy_into_writable_preferred() {
        let plan = plan_data_dir(true, false, true, false, true).unwrap();
        assert_eq!(plan.kind, DataLocationKind::Preferred);
        assert!(plan.migrate_from_legacy);
        assert!(plan.reason.contains("迁移"));
    }

    #[test]
    fn does_not_overwrite_existing_preferred_db() {
        let plan = plan_data_dir(true, true, true, false, true).unwrap();
        assert_eq!(plan.kind, DataLocationKind::Preferred);
        assert!(!plan.migrate_from_legacy);
    }

    #[test]
    fn falls_back_when_program_files_is_not_writable() {
        let plan = plan_data_dir(false, false, true, false, false).unwrap();
        assert_eq!(plan.kind, DataLocationKind::Fallback);
        assert!(!plan.migrate_from_legacy);
        assert!(plan.reason.contains("Program Files") || plan.reason.contains("不可写"));
    }

    #[test]
    fn keeps_legacy_in_place_when_install_dir_blocked() {
        let plan = plan_data_dir(false, false, true, false, true).unwrap();
        assert_eq!(plan.kind, DataLocationKind::Legacy);
        assert!(!plan.migrate_from_legacy);
        assert!(plan.reason.contains("旧版"));
    }

    #[test]
    fn uses_existing_fallback_db_when_blocked() {
        let plan = plan_data_dir(false, false, true, true, true).unwrap();
        assert_eq!(plan.kind, DataLocationKind::Fallback);
        assert!(!plan.migrate_from_legacy);
    }

    #[test]
    fn errors_when_nothing_is_writable() {
        let err = plan_data_dir(false, false, false, false, false).unwrap_err();
        assert!(err.contains("无法启动"));
    }

    #[test]
    fn migrate_copies_db_and_images_and_leaves_source() {
        let root = unique_temp("migrate");
        let from = root.join("legacy");
        let to = root.join("data");
        fs::create_dir_all(from.join("images")).unwrap();
        fs::write(from.join("cards.db"), b"db-bytes").unwrap();
        fs::write(from.join("cards.db-wal"), b"wal").unwrap();
        fs::write(from.join("images/card.png"), b"img").unwrap();

        migrate_legacy_data(&from, &to).unwrap();

        assert_eq!(fs::read(to.join("cards.db")).unwrap(), b"db-bytes");
        assert_eq!(fs::read(to.join("cards.db-wal")).unwrap(), b"wal");
        assert_eq!(fs::read(to.join("images/card.png")).unwrap(), b"img");
        assert_eq!(fs::read(from.join("cards.db")).unwrap(), b"db-bytes");
        assert_eq!(fs::read(from.join("images/card.png")).unwrap(), b"img");
        let _ = fs::remove_dir_all(&root);
    }
}