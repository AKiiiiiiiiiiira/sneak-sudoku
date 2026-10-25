//! 多语言（i18n）—— 与 `i18n/` 目录下那套脚本同源。
//!
//! ## 词条从哪来
//! `i18n/locale/<lang>.json`，由 `i18n/tools/{extract,sync,apply}.py` 维护。
//! 这里用 `include_str!` 在**编译期**内联进二进制：运行时不读盘、不联网，
//! 翻译与 exe 永远同版本；代价是改了 json 要重新 build。
//!
//! ## 与前端的分工
//! 前端的词条由 `tools/build_index.py` 内联进 `ui/index.html`，
//! 两端读的是**同一份** `i18n/locale/<lang>.json`，但各自内嵌、互不依赖 ——
//! Rust 侧不需要等前端起来，前端也不需要 invoke 一个命令去取词。
//!
//! ## 语种怎么切
//! 前端把 `CFG.lang` 塞进 `settings_sync`，`commands.rs` 调 `set_lang()`；
//! 之后每次重建托盘菜单（`tray::rebuild_menu`）都会重新走一遍 `t()`，
//! 所以切换是**即时**的，不用重启。
//!
//! ## 锁定项
//! `Sneak Sudoku` 在任何语言里都原样保留（窗口标题栏 / 贴边标签 / 托盘菜单）。
//! 这一点由 `i18n/tools/apply.py` 在写语言包时校验，Rust 侧不重复校验。

use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};

/// 支持的语言。**顺序即托盘菜单里「语言」子菜单的顺序**，改这里就够了。
pub const LANGS: [(&str, &str); 9] = [
    ("zh-CN", "简体中文"),
    ("en-US", "English"),
    ("ja-JP", "日本語"),
    ("zh-TW", "繁體中文"),
    ("ko-KR", "한국어"),
    ("es-ES", "Español"),
    ("fr-FR", "Français"),
    ("de-DE", "Deutsch"),
    ("ru-RU", "Русский"),
];

/// 编译期内联的语言包原文。`include_str!` 的路径相对**本文件**，
/// 所以 `../../i18n/locale/` 指到 `sneak-sudoku/i18n/locale/`。
const RAW: [(&str, &str); 8] = [
    (include_str!("../../i18n/locale/en-US.json"), "en-US"),
    (include_str!("../../i18n/locale/ja-JP.json"), "ja-JP"),
    (include_str!("../../i18n/locale/zh-TW.json"), "zh-TW"),
    (include_str!("../../i18n/locale/ko-KR.json"), "ko-KR"),
    (include_str!("../../i18n/locale/es-ES.json"), "es-ES"),
    (include_str!("../../i18n/locale/fr-FR.json"), "fr-FR"),
    (include_str!("../../i18n/locale/de-DE.json"), "de-DE"),
    (include_str!("../../i18n/locale/ru-RU.json"), "ru-RU"),
];

static PACKS: OnceLock<HashMap<&'static str, HashMap<String, String>>> = OnceLock::new();
static LANG: OnceLock<RwLock<String>> = OnceLock::new();

fn lang_lock() -> &'static RwLock<String> {
    LANG.get_or_init(|| RwLock::new(String::from("zh-CN")))
}

fn packs() -> &'static HashMap<&'static str, HashMap<String, String>> {
    PACKS.get_or_init(|| {
        let mut all = HashMap::new();
        for (json, code) in RAW.iter() {
            let mut inner = HashMap::new();
            // 单份 json 解析失败不能拖垮整个菜单，只让这一种语言退回中文。
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(json) {
                if let Some(obj) = v.get("strings").and_then(|x| x.as_object()) {
                    for (k, val) in obj.iter() {
                        if let Some(s) = val.as_str() {
                            inner.insert(k.clone(), s.to_string());
                        }
                    }
                }
            }
            all.insert(*code, inner);
        }
        all
    })
}

/// 语言码归一化：认得就原样返回；认不出时先按主语言兜底（`en-GB`→`en-US`），
/// 再不行退回 `zh-CN`。避免前端传来个野值就让整本菜单变回中文以外的乱码。
fn norm(lang: &str) -> &'static str {
    for &(code, _) in LANGS.iter() {
        if code == lang {
            return code;
        }
    }
    let base = lang.split('-').next().unwrap_or("");
    if !base.is_empty() {
        for &(code, _) in LANGS.iter() {
            if code.split('-').next() == Some(base) {
                return code;
            }
        }
    }
    "zh-CN"
}

/// 切换当前语言。
pub fn set_lang(lang: &str) {
    if let Ok(mut g) = lang_lock().write() {
        *g = String::from(norm(lang));
    }
}

/// 当前语言码。
pub fn lang() -> String {
    lang_lock().read().map(|g| g.clone()).unwrap_or_else(|_| String::from("zh-CN"))
}

/// 翻译。查不到就原样返回（中文兜底，菜单永远不空）。
///
/// 与前端 `tr()` 保持同一条规则：**先整串、再 trim 后**两级查找。
/// extract.py 收录词条时会 trim 掉首尾空白（`'用了 '` → `用了`），
/// 命中 trim 那次要把原文被 trim 掉的空白补回去，否则界面出现
/// `Used5times` 这种粘连。
pub fn t(zh: &str) -> String {
    let lang = lang();
    if lang == "zh-CN" {
        return zh.to_string();
    }
    let packs = packs();
    let pack = match packs.get(lang.as_str()) {
        Some(p) => p,
        None => return zh.to_string(),
    };
    if let Some(v) = pack.get(zh) {
        return v.clone();
    }
    let trimmed = zh.trim();
    if trimmed == zh {
        return zh.to_string();
    }
    match pack.get(trimmed) {
        None => zh.to_string(),
        Some(v) => {
            let lead: String = zh.chars().take_while(|c| c.is_whitespace()).collect();
            let trail: String = zh.chars().rev().take_while(|c| c.is_whitespace()).collect();
            let trail: String = trail.chars().rev().collect();
            let mut out = String::new();
            if !lead.is_empty() && !v.starts_with(&lead) {
                out.push_str(&lead);
            }
            out.push_str(v);
            if !trail.is_empty() && !out.ends_with(&trail) {
                out.push_str(&trail);
            }
            out
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    // LANG 是全局的，而 cargo test 默认多线程跑用例 —— 语言相关的用例必须串行，
    // 否则 A 用例刚 set_lang("en-US")，B 用例就按英文断言完了。
    static LOCK: Mutex<()> = Mutex::new(());

    fn with_lang<F: FnOnce()>(lang: &str, f: F) {
        let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        set_lang(lang);
        f();
        set_lang("zh-CN");
    }

    #[test]
    fn 默认中文原样返回() {
        with_lang("zh-CN", || {
            assert_eq!(t("退出 Sneak Sudoku"), "退出 Sneak Sudoku");
            assert_eq!(t("潜行模式"), "潜行模式");
        });
    }

    #[test]
    fn 切英文后托盘全换() {
        with_lang("en-US", || {
            assert_eq!(lang(), "en-US");
            assert_eq!(t("打开/关闭"), "Open / close");
            assert_eq!(t("潜行模式"), "Stealth Mode");
            assert_eq!(t("帮助"), "Help");
        });
    }

    /// 硬约束：游戏名在任何语言里都是 Sneak Sudoku。
    #[test]
    fn 游戏名永不翻译() {
        // 注意：任何读 t() 的断言都必须待在 with_lang() 里 —— LANG 是全局的，
        // 锁外的断言会读到别的用例残留的语言，表现出来就是"时好时坏"。
        with_lang("zh-CN", || {
            assert_eq!(t("退出 Sneak Sudoku"), "退出 Sneak Sudoku");
        });
        for &(code, _) in LANGS.iter() {
            with_lang(code, || {
                let s = t("退出 Sneak Sudoku");
                assert!(
                    s.contains("Sneak Sudoku"),
                    "{} 下游戏名丢了：{:?}",
                    code,
                    s
                );
            });
        }
    }

    #[test]
    fn 八种语言都能装载() {
        for &(code, _) in LANGS.iter() {
            with_lang(code, || {
                assert_eq!(lang(), code);
                // 翻译过就一定不再是中文原文；zh-CN 则应当原样。
                let v = t("关于");
                if code == "zh-CN" {
                    assert_eq!(v, "关于");
                } else {
                    assert_ne!(v, "关于", "{} 没翻「关于」", code);
                }
            });
        }
    }

    #[test]
    fn 语言码归一化() {
        with_lang("en-GB", || assert_eq!(lang(), "en-US"));
        with_lang("xx-YY", || assert_eq!(lang(), "zh-CN"));
        with_lang("", || assert_eq!(lang(), "zh-CN"));
    }

    /// extract.py 收录时 trim 过，命中 trim 那次要把空白补回去。
    #[test]
    fn 首尾空格不丢() {
        with_lang("en-US", || {
            assert_eq!(t("帮助 "), "Help ");
            assert_eq!(t(" 帮助"), " Help");
            assert_eq!(t("帮助"), "Help");
        });
    }
}
