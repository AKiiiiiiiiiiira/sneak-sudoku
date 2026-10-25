// Windows 专用的发布入口。
//
// 之所以要单独一个 main.rs 而不是直接用 lib.rs 的 run()：
// GUI 子系统需要 `#![windows_subsystem = "windows"]`，而这个属性
// 写在 lib.rs 上会污染测试（cargo test 出的测试二进制就没有控制台了）。
// 两者拆开后，只有真正的 app 二进制是 GUI 子系统。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    sneak_sudoku_lib::run()
}
