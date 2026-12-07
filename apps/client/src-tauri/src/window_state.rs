//! 主窗口的大小和位置（设置 → 系统 →「记住窗口大小和位置」，默认开）。
//!
//! - 主窗口在三个桌面平台都先建成隐藏的（各平台 tauri.*.conf.json 里 `visible: false`），
//!   这里摆好大小、位置再显示，免得先按配置的尺寸闪一下再跳。
//! - 开着：关窗口、退出时把位置（外框左上角，物理像素）、内容区大小（逻辑像素）、是不是最大化存进
//!   应用配置目录的 window.json，下次启动照着摆。最大化时不更新普通大小，取消最大化能回到原来那么大。
//!   记的位置落在已经拔掉的显示器上（标题栏那条看不到）时，用记下的大小在主显示器居中。
//! - 关着、第一次打开、记录读不出来：用默认大小（DEFAULT_W × DEFAULT_H，逻辑像素），
//!   屏幕可用区放不下就缩到可用区的 92%，在窗口所在的显示器居中。
//!   默认宽要比前端的 WIDE_MIN（1100，lib/detail-pane.ts）宽，侧边栏才不会收成图标栏。
//! - 只存这台电脑，不同步。开机自启时最小化照旧（autostart.rs，页面加载完才最小化），大小用记下的。
//! - 手机不编译这里的窗口逻辑，开关也不显示。

// 手机只用到开关的两个命令，别的函数在手机上没人调
#![cfg_attr(mobile, allow(dead_code))]

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};

const FILE: &str = "window.json";
/// 默认大小（逻辑像素）：侧边栏 248 + 列表 + 详情 400 都放得下。
pub const DEFAULT_W: f64 = 1360.0;
pub const DEFAULT_H: f64 = 880.0;
/// 和 tauri.conf.json 的 minWidth / minHeight 一致。
const MIN_W: f64 = 800.0;
const MIN_H: f64 = 600.0;
/// 屏幕放不下默认大小时，占可用区的比例。
const FIT: f64 = 0.92;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Geom {
    /// 外框左上角，物理像素（多显示器时可能是负数）。
    pub x: i32,
    pub y: i32,
    /// 内容区大小，逻辑像素（换了缩放比例也照样合适）。
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Saved {
    #[serde(default = "yes")]
    remember: bool,
    #[serde(default)]
    geom: Option<Geom>,
}

fn yes() -> bool {
    true
}

impl Default for Saved {
    fn default() -> Self {
        Saved { remember: true, geom: None }
    }
}

fn file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE))
}

fn read<R: Runtime>(app: &AppHandle<R>) -> Saved {
    file(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Saved>(&s).ok())
        .unwrap_or_default()
}

fn write<R: Runtime>(app: &AppHandle<R>, s: &Saved) -> Result<(), String> {
    let p = file(app).ok_or_else(|| "no app config dir".to_string())?;
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, serde_json::to_string(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// 「记住窗口大小和位置」开着吗（默认开）。
#[tauri::command]
pub fn window_remember_get<R: Runtime>(app: AppHandle<R>) -> bool {
    read(&app).remember
}

/// 开 / 关。关的时候把记下的位置也清掉，下次用默认大小居中。
#[tauri::command]
pub fn window_remember_set<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<(), String> {
    let mut s = read(&app);
    s.remember = on;
    if !on {
        s.geom = None;
    }
    write(&app, &s)
}

/// 矩形（物理像素）：x, y, 宽, 高。
type Rect = (i64, i64, i64, i64);

fn overlap(a: Rect, b: Rect) -> (i64, i64) {
    let w = (a.0 + a.2).min(b.0 + b.2) - a.0.max(b.0);
    let h = (a.1 + a.3).min(b.1 + b.3) - a.1.max(b.1);
    (w.max(0), h.max(0))
}

/// 窗口顶上那条（标题栏，约 32 逻辑像素高）在某块显示器的可用区里露出至少 120 × 16 物理像素，才算看得到、拖得动。
pub fn reachable(win: Rect, scale: f64, areas: &[Rect]) -> bool {
    let bar = (win.0, win.1, win.2, (32.0 * scale).round() as i64);
    areas.iter().any(|a| {
        let (w, h) = overlap(bar, *a);
        w >= 120 && h >= 16
    })
}

/// 默认大小（逻辑像素）：放得下就 DEFAULT，放不下缩到可用区的 FIT，但不小于最小尺寸。
pub fn default_size(area_w: f64, area_h: f64) -> (f64, f64) {
    let w = DEFAULT_W.min((area_w * FIT).floor()).max(MIN_W.min(area_w));
    let h = DEFAULT_H.min((area_h * FIT).floor()).max(MIN_H.min(area_h));
    (w, h)
}

/// 记下的大小不超过这块屏的可用区（逻辑像素）。
fn fit_size(w: f64, h: f64, area_w: f64, area_h: f64) -> (f64, f64) {
    (w.max(MIN_W).min(area_w), h.max(MIN_H).min(area_h))
}

#[cfg(desktop)]
mod desktop {
    use super::*;
    use std::sync::Mutex;
    use tauri::{LogicalSize, Monitor, PhysicalPosition, WebviewWindow};

    /// 窗口最近一次「普通状态」（没最大化、没最小化）的位置和大小，关窗口时存它。
    #[derive(Default)]
    pub struct Live(pub Mutex<Option<Geom>>);

    fn area(m: &Monitor) -> Rect {
        let a = m.work_area();
        (a.position.x as i64, a.position.y as i64, a.size.width as i64, a.size.height as i64)
    }

    /// 窗口外框 = 内容区 + 边框；隐藏的窗口有时量不出来，量不出来就当没有边框。
    fn outer_px<R: Runtime>(w: &WebviewWindow<R>) -> (i64, i64) {
        match (w.outer_size(), w.inner_size()) {
            (Ok(o), _) if o.width > 0 => (o.width as i64, o.height as i64),
            (_, Ok(i)) => (i.width as i64, i.height as i64),
            _ => (0, 0),
        }
    }

    fn center_on<R: Runtime>(w: &WebviewWindow<R>, m: &Monitor, size: (f64, f64)) {
        let (ax, ay, aw, ah) = area(m);
        let s = m.scale_factor();
        // 先挪到这块屏上，再按它的缩放设大小
        let _ = w.set_position(PhysicalPosition::new(ax as i32, ay as i32));
        let _ = w.set_size(LogicalSize::new(size.0, size.1));
        let (ow, oh) = outer_px(w);
        let ow = if ow > 0 { ow } else { (size.0 * s) as i64 };
        let oh = if oh > 0 { oh } else { (size.1 * s) as i64 };
        let x = ax + ((aw - ow) / 2).max(0);
        let y = ay + ((ah - oh) / 2).max(0);
        let _ = w.set_position(PhysicalPosition::new(x as i32, y as i32));
    }

    fn snapshot<R: Runtime>(w: &WebviewWindow<R>) -> Option<Geom> {
        if w.is_minimized().unwrap_or(false) || w.is_maximized().unwrap_or(false) || !w.is_visible().unwrap_or(false) {
            return None;
        }
        let p = w.outer_position().ok()?;
        let s = w.scale_factor().ok()?;
        let i = w.inner_size().ok()?;
        if i.width == 0 || i.height == 0 {
            return None;
        }
        Some(Geom { x: p.x, y: p.y, width: (i.width as f64 / s).round(), height: (i.height as f64 / s).round(), maximized: false })
    }

    /// 启动时：主窗口（隐藏着）摆好再显示。出什么错都要显示出来。
    pub fn restore<R: Runtime>(app: &AppHandle<R>) {
        let Some(w) = app.get_webview_window("main") else { return };
        app.manage(Live::default());
        let saved = read(app);
        let monitors = w.available_monitors().unwrap_or_default();
        let here = w.current_monitor().ok().flatten().or_else(|| w.primary_monitor().ok().flatten()).or_else(|| monitors.first().cloned());
        let mut maximize = false;
        if let Some(m) = here.as_ref() {
            let wa = area(m);
            let s = m.scale_factor();
            let fallback = default_size(wa.2 as f64 / s, wa.3 as f64 / s);
            match saved.geom.filter(|_| saved.remember) {
                Some(g) => {
                    // 找位置所在的那块屏（按左上角），算可见性用它的缩放
                    let target = monitors
                        .iter()
                        .find(|mm| {
                            let a = area(mm);
                            overlap((g.x as i64, g.y as i64, 1, 1), a) != (0, 0)
                        })
                        .unwrap_or(m);
                    let ts = target.scale_factor();
                    let ta = area(target);
                    let size = fit_size(g.width, g.height, ta.2 as f64 / ts, ta.3 as f64 / ts);
                    let px = ((size.0 * ts) as i64, (size.1 * ts) as i64);
                    let areas: Vec<Rect> = monitors.iter().map(area).collect();
                    if reachable((g.x as i64, g.y as i64, px.0, px.1), ts, &areas) {
                        let _ = w.set_position(PhysicalPosition::new(g.x, g.y));
                        let _ = w.set_size(LogicalSize::new(size.0, size.1));
                    } else {
                        // 原来那块屏不在了：主显示器居中，大小照记下的（放不下就缩）
                        let pm = w.primary_monitor().ok().flatten().unwrap_or_else(|| m.clone());
                        let pa = area(&pm);
                        let ps = pm.scale_factor();
                        center_on(&w, &pm, fit_size(g.width, g.height, pa.2 as f64 / ps, pa.3 as f64 / ps));
                    }
                    maximize = g.maximized;
                }
                None => center_on(&w, m, fallback),
            }
        }
        if let Some(live) = app.try_state::<Live>() {
            if let Ok(mut l) = live.0.lock() {
                *l = current(&w);
            }
        }
        let _ = w.show();
        if maximize {
            let _ = w.maximize();
        }
    }

    /// 隐藏时 snapshot 不取，开头这次直接量。
    fn current<R: Runtime>(w: &WebviewWindow<R>) -> Option<Geom> {
        let p = w.outer_position().ok()?;
        let s = w.scale_factor().ok()?;
        let i = w.inner_size().ok()?;
        Some(Geom { x: p.x, y: p.y, width: (i.width as f64 / s).round(), height: (i.height as f64 / s).round(), maximized: false })
    }

    /// 主窗口挪了、改了大小：普通状态下记进内存。
    pub fn track<R: Runtime>(w: &WebviewWindow<R>) {
        if w.label() != "main" {
            return;
        }
        if let (Some(g), Some(live)) = (snapshot(w), w.app_handle().try_state::<Live>()) {
            if let Ok(mut l) = live.0.lock() {
                *l = Some(g);
            }
        }
    }

    /// 关主窗口、退出时：开着就写进 window.json。
    pub fn save<R: Runtime>(app: &AppHandle<R>) {
        let Some(w) = app.get_webview_window("main") else { return };
        let mut s = read(app);
        if !s.remember {
            return;
        }
        track(&w);
        let Some(live) = app.try_state::<Live>() else { return };
        let Some(mut g) = live.0.lock().ok().and_then(|l| *l) else { return };
        g.maximized = w.is_maximized().unwrap_or(false);
        s.geom = Some(g);
        let _ = write(app, &s);
    }
}

#[cfg(desktop)]
pub use desktop::{restore, save, track};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_fits_screen() {
        assert_eq!(default_size(1707.0, 928.0), (1360.0, 853.0));
        assert_eq!(default_size(1280.0, 680.0), (1177.0, 625.0));
        assert_eq!(default_size(2560.0, 1400.0), (1360.0, 880.0));
        // 小屏不小于最小尺寸，但也不超出屏幕
        assert_eq!(default_size(820.0, 620.0), (800.0, 600.0));
        assert_eq!(default_size(700.0, 500.0), (700.0, 500.0));
    }

    #[test]
    fn unplugged_monitor_not_reachable() {
        let main = (0, 0, 2560, 1392);
        assert!(reachable((100, 100, 1800, 1200), 1.5, &[main]));
        // 在右边那块已经拔掉的屏上
        assert!(!reachable((2700, 100, 1800, 1200), 1.5, &[main]));
        // 只露出一点点边
        assert!(!reachable((2500, 100, 1800, 1200), 1.5, &[main]));
        // 标题栏在屏幕上面看不到
        assert!(!reachable((100, -900, 1800, 900), 1.5, &[main]));
    }

    #[test]
    fn old_file_defaults_to_remember() {
        let s: Saved = serde_json::from_str("{}").unwrap();
        assert!(s.remember && s.geom.is_none());
    }
}
