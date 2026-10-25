fn main() {
    // 生成的 Windows 资源依赖 icon.ico 必须存在，
    // 即便 tauri.conf.json 里 bundle.active = false 也一样，
    // 否则 tauri-build 在 Windows 上直接失败。
    tauri_build::build()
}
