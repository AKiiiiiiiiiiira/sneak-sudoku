fn main() {
    // 生成的 Windows 资源依赖 icon.ico 必须存在，
    // 即便 tauri.conf.json 里 bundle.active = false 也一样，
    // 否则 tauri-build 在 Windows 上直接失败。
    tauri_build::build();

    // ---- Steam：把 steam_api64.dll 放到 exe 旁边 ----
    // steamworks-sys 的构建脚本只把 DLL 拷进它自己的 OUT_DIR
    // （target/<profile>/build/steamworks-sys-<hash>/out/），不会放到 exe 旁边；
    // 而 exe 是加载期链接它的 —— 少了这个文件，双击 exe 直接报"找不到 steam_api64.dll"。
    // steamworks-sys 声明了 `links = "steam_api"`，且是本包的直接依赖，
    // 所以 Cargo 保证它的构建脚本先于本脚本跑完，这里一定找得到。
    if std::env::var_os("CARGO_FEATURE_STEAM").is_some() {
        copy_steam_dll();
    }
}

fn copy_steam_dll() {
    use std::path::PathBuf;

    let out_dir = match std::env::var_os("OUT_DIR") {
        Some(d) => PathBuf::from(d),
        None => return,
    };
    // OUT_DIR = target/<profile>/build/sneak-sudoku-<hash>/out → 往上三层 = target/<profile>
    let profile_dir = match out_dir.ancestors().nth(3) {
        Some(p) => p.to_path_buf(),
        None => return,
    };

    // build/ 下可能残留多个 steamworks-sys-<hash>（换过版本 / 换过编译参数），取最新的那份
    let mut newest: Option<(std::time::SystemTime, PathBuf)> = None;
    if let Ok(rd) = std::fs::read_dir(profile_dir.join("build")) {
        for ent in rd.flatten() {
            let name = ent.file_name().to_string_lossy().to_string();
            if !name.starts_with("steamworks-sys-") {
                continue;
            }
            let dll = ent.path().join("out").join("steam_api64.dll");
            if let Ok(meta) = std::fs::metadata(&dll) {
                let t = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                if newest.as_ref().map(|(nt, _)| t > *nt).unwrap_or(true) {
                    newest = Some((t, dll));
                }
            }
        }
    }

    match newest {
        Some((_, dll)) => {
            let dest = profile_dir.join("steam_api64.dll");
            if let Err(e) = std::fs::copy(&dll, &dest) {
                println!("cargo:warning=拷贝 steam_api64.dll 失败：{}", e);
            }
        }
        None => println!(
            "cargo:warning=没找到 steamworks-sys 产出的 steam_api64.dll，\
             请手动把它放到 exe 旁边（SDK 的 redistributable_bin/win64/ 下）"
        ),
    }
}
