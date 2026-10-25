//! 菜单的**单一真源** + 原生菜单构建（方案 §8.1 / §8.2）。
//!
//! 菜单要出现在两处：托盘右击（窗口可能已隐藏，只能原生）与窗口内右击
//! （要继承主题，自绘 HTML 更好看）。如果两处各写一份清单，必然走样。
//!
//! 所以这里的做法是：**Rust 定义一份 `MenuSpec` 树**，
//! ① 用它构建托盘原生菜单，② 通过 `app_get_menu_spec` command 交给前端自绘。
//! 两端都从这棵树派生，改一处两边同时生效。
//!
//! ## 为什么 `range` 类要退化成步进子菜单
//! Win32 原生菜单没有滑条控件。想在托盘侧提供透明度调节，
//! 只能退化成 30%…100% 的步进项（`MenuItem` 循环）。零依赖且够用。
//! 真正要拖滑条请用窗口内的自绘菜单。

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, Submenu},
    AppHandle, Runtime,
};

/// 九宫格锚点顺序（与前端 `ANCHOR_OPTS` 保持一致）。
///
/// 标签写中文 —— 它是**词条 key**，显示前一律过 `crate::i18n::t()`。
/// 别在这里直接写英文：那样就成了第二份真源，改文案要改两处。
pub const ANCHORS: [(&str, &str); 9] = [
    ("top-left", "左上"),
    ("top", "上"),
    ("top-right", "右上"),
    ("left", "左中"),
    ("center", "居中"),
    ("right", "右中"),
    ("bottom-left", "左下"),
    ("bottom", "下"),
    ("bottom-right", "右下"),
];

/// 潜行模式透明度档（策划指定 20/40/60/80，本轮追加 100 = 不透明；60 为默认）。
/// 与前端 `STEALTH_OPTS` 保持一致。
/// 100 档的语义：潜行模式退化为**完全不透明**（移出棋盘也不淡出），
/// 前端 `idleOpacity()` = stealthPct/100 = 1 → CSS 变量 --st = 1。
pub const STEALTH_STEPS: [u32; 5] = [100, 80, 60, 40, 20];

// ======================================================================
// 1. MenuSpec —— 可序列化的菜单定义
// ======================================================================

/// 菜单项类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    /// 立即执行的动作
    Action,
    /// 可勾选的开关
    Check,
    /// 单选（组内互斥）
    Radio,
    /// 浮层/面板（打开窗口里的面板，不新开窗口）
    Panel,
}

/// 一个菜单项。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpecItem {
    pub id: String,
    /// 中文名（zh-CN）；en-US 词条在 `LABELS_EN` 里按 id 查
    pub label: String,
    pub kind: ItemKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    /// 勾选型用：是否被禁用（如"已通关关卡只认种子号"时的难度项）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<bool>,
    /// 快捷键提示文本
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    /// 子菜单 / 单选组的选项
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<SpecItem>,
    /// 策划要求从**原生托盘菜单**隐藏的项（如「躲边模式显示游戏名」
    /// 「立即躲藏 / 恢复」）。仅影响托盘原生菜单渲染，**不删字段**——
    /// 同一棵 `spec()` 还供窗口内自绘菜单与自检清单使用，且
    /// `menuAction` 的分发仍保留这些分支，旧存档菜单逻辑不断。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
}

impl SpecItem {
    fn action(id: &str, label: &str) -> Self {
        SpecItem {
            id: id.into(),
            label: label.into(),
            kind: ItemKind::Action,
            checked: None,
            disabled: None,
            hint: None,
            items: vec![],
            hidden: None,
        }
    }
    fn check(id: &str, label: &str, checked: bool) -> Self {
        SpecItem {
            id: id.into(),
            label: label.into(),
            kind: ItemKind::Check,
            checked: Some(checked),
            disabled: None,
            hint: None,
            items: vec![],
            hidden: None,
        }
    }
    fn panel(id: &str, label: &str) -> Self {
        SpecItem {
            id: id.into(),
            label: label.into(),
            kind: ItemKind::Panel,
            checked: None,
            disabled: None,
            hint: None,
            items: vec![],
            hidden: None,
        }
    }
    fn sub(id: &str, label: &str, items: Vec<SpecItem>) -> Self {
        SpecItem {
            id: id.into(),
            label: label.into(),
            kind: ItemKind::Action,
            checked: None,
            disabled: None,
            hint: None,
            items,
            hidden: None,
        }
    }
    /// 单选组。**当前选中值不写在父项上**，而是写进每个子项自己的
    /// `checked`（至多一个为 `true`）。父项的 `checked` 恒为 `None`。
    fn radio(id: &str, label: &str, items: Vec<SpecItem>) -> Self {
        SpecItem {
            id: id.into(),
            label: label.into(),
            kind: ItemKind::Radio,
            checked: None,
            disabled: None,
            hint: Some("radio".into()),
            items,
            hidden: None,
        }
    }
    fn opt(id: &str, label: &str, checked: bool) -> Self {
        let mut s = SpecItem::check(id, label, checked);
        s.hint = Some("option".into());
        s
    }
}

// ======================================================================
// 2. 设置快照 —— 决定哪些项显示成勾选态
// ======================================================================

/// 从前端 localStorage 真值同步过来的设置。
///
/// 只取渲染菜单需要的那几项；菜单本身不持有真值（方案 §8.1）。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flags {
    pub always_on_top: bool,
    pub size_preset: String,
    pub anchor: String,
    pub theme: String,
    pub lang: String,
    pub opacity_base: f64,
    /// 隐藏方式：'edge' 躲边 | 'stealth' 潜行（策划：二选一）
    pub hide_mode: String,
    /// 潜行模式当前档位（80/60/40/20）。`None` = 前端还没回灌过，
    /// 菜单按出厂默认 60% 打勾。不收 Option 的话，serde 遇到旧版前端
    /// 不带这个字段会整条 settings_sync 失败，托盘菜单就再也不同步了。
    #[serde(default)]
    pub stealth_pct: Option<u32>,
    /// 躲边模式是否在露出的标签上显示游戏名
    pub edge_label: bool,
    pub show_error: bool,
    pub show_highlight: bool,
    pub show_remaining: bool,
    pub thick_blocks: bool,
    pub window_visible: bool,
}

/// 「大小」档位的**唯一顺序真源**。
///
/// 之前 `Flags::size_idx()` 与 `spec()` 里各写了一份 `["S","M","L","XL"]`，
/// 两份必须同步 —— 加档时漏改一处，单选组的 index 就会错位
/// （勾中的档位和实际生效的档位对不上，且不报错）。
/// 现在只留这一份，两边都从它派生。
pub const SIZE_ORDER: [&str; 5] = ["S", "M", "L", "XL", "XXL"];

impl Flags {
    fn size_idx(&self) -> usize {
        SIZE_ORDER
            .iter()
            .position(|s| *s == self.size_preset)
            .unwrap_or(1)
    }
    fn anchor_idx(&self) -> usize {
        ANCHORS
            .iter()
            .position(|(id, _)| *id == self.anchor)
            .unwrap_or(4)
    }
fn theme_idx(&self) -> usize {
    // 顺序必须与前端 THEME_OPTS 完全一致，否则托盘勾选的永远是错的那一项。
    // "表格"（sheet，显示名=办公1）= 策划给的 Excel 拟态配色；office2/office3 由表格派生，仅换品牌绿。
    ["classic", "midnight", "paper", "glass", "sheet", "office2", "office3"]
        .iter()
        .position(|s| *s == self.theme)
        .unwrap_or(0)
}
}

// ======================================================================
// 3. MenuSpec 树
// ======================================================================

/// 构建菜单树。`tray` 为真时追加「显示/隐藏窗口」两项（方案 §8.2 末）。
pub fn spec(flags: &Flags, tray: bool) -> Vec<SpecItem> {
    let sizes = SIZE_ORDER;
    let si = flags.size_idx();
    let size_items: Vec<SpecItem> = sizes
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let mut o = SpecItem::opt(&format!("size.{s}"), &format!("{s}  {}", crate::win::size_of(s).0), i == si);
            o.hint = Some("size".into());
            o
        })
        .collect();

    let anchor_items: Vec<SpecItem> = ANCHORS
        .iter()
        .enumerate()
        .map(|(i, (id, label))| {
            let mut o = SpecItem::opt(&format!("snap.{id}"), &crate::i18n::t(label), i == flags.anchor_idx());
            o.hint = Some("snap".into());
            o
        })
        .collect();

    // 主题清单。顺序 = id 顺序 = 前端 THEME_OPTS 顺序，改一处必须改三处。
    // 办公1 = 原「表格」(sheet)，office2/office3 由表格派生，仅换品牌绿。
    let themes = ["经典", "午夜", "纸张", "玻璃", "办公1", "办公2", "办公3"];
    let theme_items: Vec<SpecItem> = themes
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let mut o = SpecItem::opt(&format!("theme.{i}"), &crate::i18n::t(t), i == flags.theme_idx());
            o.hint = Some("theme".into());
            o
        })
        .collect();

    /* 语言清单。刻意**不**过 t()：语言选择器一律显示该语言的本名，
       一个把界面切成英文的用户仍然要能认出「简体中文」「日本語」。
       与前端 LANG_OPTS 同一口径（那边也进了 wrap.py 的 skip 名单）。 */
    let lang_items: Vec<SpecItem> = crate::i18n::LANGS
        .iter()
        .map(|(code, name)| {
            SpecItem::opt(&format!("lang.{}", code.split('-').next().unwrap_or(code)), name, flags.lang == *code)
        })
        .collect();

    let mut v: Vec<SpecItem> = Vec::new();

    v.push(SpecItem::sub(
        "boss",
        &crate::i18n::t("老板键"),
        vec![
            SpecItem {
                id: "boss.record".into(),
                label: crate::i18n::t("录制…"),
                kind: ItemKind::Action,
                checked: None,
                disabled: None,
                hint: Some(crate::i18n::t("默认 Ctrl+Alt+S")),
                items: vec![],
                hidden: None,
            },
            SpecItem::action("boss.reset", &crate::i18n::t("重置为 Ctrl+Alt+S")),
        ],
    ));

    v.push(SpecItem::radio("size", &crate::i18n::t("窗口大小"), size_items));
    v.push(SpecItem::check("topmost", &crate::i18n::t("始终置顶"), flags.always_on_top));
    v.push(SpecItem::radio("snap", &crate::i18n::t("窗口定位"), anchor_items));

    /* 隐藏方式二选一（策划）：躲边 = 滑进屏幕边只留标签；
       潜行 = 棋盘原地变透明。选中态以 hide_mode 为真值。 */
    let is_edge = flags.hide_mode != "stealth";
    v.push(SpecItem::radio(
        "hidemode",
        &crate::i18n::t("隐藏方式"),
        vec![
            SpecItem::opt("hidemode.edge", &crate::i18n::t("躲边模式"), is_edge),
            SpecItem::opt("hidemode.stealth", &crate::i18n::t("潜行模式"), !is_edge),
        ],
    ));

    /* 潜行模式的透明度档：策划指定 20/40/60/80。
       勾选态以 Rust 侧记住的 stealth_pct 为真值（前端 settings_sync 回灌），
       拿不到时退回 60% —— 与前端 CFG.stealthPct 的出厂默认一致。 */
    let cur_stealth = flags.stealth_pct.unwrap_or(60);
    let stealth_items: Vec<SpecItem> = STEALTH_STEPS
        .iter()
        .map(|p| {
            let mut o = SpecItem::opt(&format!("stealth.{p}"), &format!("{p}%"), *p == cur_stealth);
            o.hint = Some("stealth".into());
            o
        })
        .collect();
    v.push(SpecItem::radio("stealth", &crate::i18n::t("潜行透明度"), stealth_items));

    /* 滑动动画档：越短越不引人注意（前端同档位） */
    let anim_items: Vec<SpecItem> = [0u32, 100, 160, 220, 300]
        .iter()
        .map(|ms| {
            let mut o = SpecItem::opt(&format!("anim.{ms}"), &format!("{ms}ms"), *ms == 160);
            o.hint = Some("anim".into());
            o
        })
        .collect();
    v.push(SpecItem::radio("anim", &crate::i18n::t("滑动动画"), anim_items));

    // 策划：这两项从托盘菜单隐藏（与右击菜单的隐藏口径一致）。
    // 字段不删 —— 同一棵 spec() 还供窗口内自绘菜单与自检清单使用，
    // 且 menuAction 的分发仍保留，旧存档的菜单逻辑不断。
    let mut hide_label = SpecItem::check("hide.label", &crate::i18n::t("躲边模式显示游戏名"), flags.edge_label);
    hide_label.hidden = Some(true);
    v.push(hide_label);
    let mut hide_now = SpecItem::action("hide.now", &crate::i18n::t("立即躲藏 / 恢复"));
    hide_now.hidden = Some(true);
    v.push(hide_now);

    /* 过渡时长（纯 CSS 的淡入淡出，躲边/潜行两个模式共用） */
    v.push(SpecItem::radio(
        "fade",
        &crate::i18n::t("淡入淡出时长"),
        [0u32, 120, 160, 240, 400]
            .iter()
            .map(|ms| {
                let mut o = SpecItem::opt(&format!("fade.{ms}"), &format!("{ms}ms"), *ms == 160);
                o.hint = Some("fade".into());
                o
            })
            .collect(),
    ));

    v.push(SpecItem::sub(
        "theme",
        &crate::i18n::t("图形"),
        vec![SpecItem::sub(
            "theme.pick",
            &crate::i18n::t("主题"),
            theme_items,
        )]
        .into_iter()
        .chain([
            SpecItem::check("g.error", &crate::i18n::t("冲突红圈"), flags.show_error),
            SpecItem::check("g.highlight", &crate::i18n::t("行列宫荧光"), flags.show_highlight),
            SpecItem::check("g.remaining", &crate::i18n::t("数字余量"), flags.show_remaining),
            SpecItem::check("g.thick", &crate::i18n::t("粗宫线"), flags.thick_blocks),
        ])
        .collect(),
    ));

    v.push(SpecItem::radio("lang", &crate::i18n::t("语言"), lang_items));
    v.push(SpecItem::sub(
        "help",
        &crate::i18n::t("帮助"),
        vec![
            SpecItem::panel("help.play", &crate::i18n::t("玩法")),
            SpecItem::panel("help.keys", &crate::i18n::t("快捷键")),
            SpecItem::panel("help.about", &crate::i18n::t("关于")),
        ],
    ));
    v.push(SpecItem::panel("records", &crate::i18n::t("最佳成绩和成就")));

    if tray {
        v.push(SpecItem::action(
            "win.toggle",
            &crate::i18n::t(if flags.window_visible { "隐藏窗口" } else { "显示窗口" }),
        ));
    }
    v.push(SpecItem::action("quit", &crate::i18n::t("退出")));

    v
}

// ======================================================================
// 4. 原生菜单构建（托盘侧）
// ======================================================================

use tauri::menu::{IsMenuItem, MenuItemKind};

/// 托盘右键菜单的**精简五项**（策划第 8 轮：「取消托盘右击的悬浮窗口，
/// 重做托盘右击窗口」）。
///
/// 顺序严格按策划原文：打开/关闭 · 潜行模式 · 躲边模式 · 关于 ·
/// 退出 Sneak Sudoku。
///
/// 与游戏内右击菜单（前端 MENU_ITEMS）**刻意不共用一份数据**：
/// 托盘菜单要短、要直接、随手就能开关游戏与切换隐藏方式；
/// 游戏内菜单才放设置类项。原先用浮窗强行"共用一份"反而臃肿，本轮已回退。
///
/// 两种隐藏方式用 check 项呈现：Win32 原生菜单没有单选控件，但"同一时刻
/// 至多一个打勾"的 CheckMenuItem 组，视觉与行为都等价于单选。
pub fn tray_menu_spec(flags: &Flags) -> Vec<SpecItem> {
    let is_edge = flags.hide_mode == "edge";
    // 策划：文案定为固定的「打开/关闭」，**不再**随 window_visible 翻转。
    // 原生菜单每次动作后都会 rebuild_menu()，翻转文案其实一直是对的，
    // 但一个"既是开又是关"的条目读起来更直观 —— 用户看菜单时不需要
    // 先回忆当前窗口状态才知道点下去会发生什么。
    vec![
        SpecItem::action("tray.toggle", &crate::i18n::t("打开/关闭")),
        SpecItem::check("hidemode.stealth", &crate::i18n::t("潜行模式"), !is_edge),
        SpecItem::check("hidemode.edge", &crate::i18n::t("躲边模式"), is_edge),
        SpecItem::action("tray.about", &crate::i18n::t("关于")),
        // 游戏名是锁定项：任何语言都必须是 Sneak Sudoku（i18n/config.json）
        SpecItem::action("quit", &crate::i18n::t("退出 Sneak Sudoku")),
    ]
}

/// 用 tray_menu_spec 构建 Win32 原生菜单。
pub fn build_tray_menu<R: Runtime>(
    app: &AppHandle<R>,
    flags: &Flags,
) -> tauri::Result<Menu<R>> {
    let tree = tray_menu_spec(flags);
    let root = Menu::new(app)?;
    // 顶层各项收集成 MenuItemKind，最后一次性 append —— Tauri 的
    // `append_items` 收的是 `&[&dyn IsMenuItem]`，不是 `&[MenuItemKind]`，
    // 所以先攒住 kind 借用，再借一层引用传进去。
    let mut kinds: Vec<MenuItemKind<R>> = Vec::new();
    for it in &tree {
        if let Some(k) = build_item(app, it, flags)? {
            kinds.push(k);
        }
    }
    let refs: Vec<&dyn IsMenuItem<R>> = kinds.iter().map(|k| k as &dyn IsMenuItem<R>).collect();
    root.append_items(&refs)?;
    Ok(root)
}

/// 把一个 SpecItem 变成原生菜单项。返回 `None` 表示"这个节点自己不该出现
/// 在菜单里"（目前只有 items 为空且不是 check/radio 的空壳）。
fn build_item<R: Runtime>(
    app: &AppHandle<R>,
    it: &SpecItem,
    flags: &Flags,
) -> tauri::Result<Option<MenuItemKind<R>>> {
    // 策划要求从原生托盘菜单隐藏的项（hide.label / hide.now）：直接跳过不渲染
    if it.hidden.unwrap_or(false) {
        return Ok(None);
    }
    if !it.items.is_empty() {
        return Ok(Some(MenuItemKind::Submenu(build_submenu(app, it, flags)?)));
    }
    if it.checked.is_some() {
        return Ok(Some(MenuItemKind::Check(make_checkable(app, it)?)));
    }
    let enabled = !it.disabled.unwrap_or(false);
    let mi = MenuItem::with_id(app, &it.id, &it.label, enabled, None::<&str>)?;
    Ok(Some(MenuItemKind::MenuItem(mi)))
}

/// 构建子菜单。子项同样先攒 `MenuItemKind` 再借引用传给 `with_items`。
fn build_submenu<R: Runtime>(
    app: &AppHandle<R>,
    it: &SpecItem,
    flags: &Flags,
) -> tauri::Result<Submenu<R>> {
    let mut kinds: Vec<MenuItemKind<R>> = Vec::new();
    for c in &it.items {
        if let Some(k) = build_item(app, c, flags)? {
            kinds.push(k);
        }
    }
    let refs: Vec<&dyn IsMenuItem<R>> = kinds.iter().map(|k| k as &dyn IsMenuItem<R>).collect();
    Ok(Submenu::with_items(app, &it.label, true, &refs)?)
}

/// 勾选型叶子（`check` 项、以及单选组的各个 option）。
///
/// 单选组在原生菜单里退化成"至多一个打勾"的 CheckMenuItem 组 ——
/// muda / Win32 没有单选控件，但组内只有一项为真时视觉上与单选一致。
fn make_checkable<R: Runtime>(
    app: &AppHandle<R>,
    it: &SpecItem,
) -> tauri::Result<CheckMenuItem<R>> {
    let enabled = !it.disabled.unwrap_or(false);
    CheckMenuItem::with_id(
        app,
        &it.id,
        &it.label,
        enabled,
        it.checked.unwrap_or(false),
        None::<&str>,
    )
}
