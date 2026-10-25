#!/usr/bin/env bash
# ============================================================
#  Sneak Sudoku 构建环境注入（Git Bash / MSYS）
#
#  与 build.bat 等价，供 bash 下直接跑 cargo：
#    ./build.sh            增量构建 debug
#    ./build.sh release    release 构建
#
#  为什么不直接 cargo：cl.exe / link.exe 不在 PATH，
#  必须手动注入 INCLUDE / LIB / LIBPATH。
# ============================================================
set -euo pipefail

VCVARS="/c/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat"
[ -f "$VCVARS" ] || VCVARS="/c/Program Files (x86)/Microsoft Visual Studio/2019/BuildTools/VC/Auxiliary/Build/vcvars64.bat"
[ -f "$VCVARS" ] || { echo "[ERROR] 找不到 vcvars64.bat" >&2; exit 1; }

MSVC_ROOT=""
for d in /c/Program\ Files*/Microsoft\ Visual\ Studio/*/BuildTools/VC/Tools/MSVC/*/; do
    [ -d "$d" ] && MSVC_ROOT="${d%/}"
done
[ -n "$MSVC_ROOT" ] || { echo "[ERROR] 找不到 MSVC 工具目录" >&2; exit 1; }

SDK_ROOT="/c/Program Files (x86)/Windows Kits/10"
SDK_VER="$(ls "$SDK_ROOT/Include" | sort -V | tail -1)"

export INCLUDE="C:\\Program Files (x86)\\Microsoft Visual Studio\\$(echo "$MSVC_ROOT" | sed 's|/c/Program Files (x86)/||' | sed 's|BuildTools.*||')BuildTools\\VC\\Tools\\MSVC\\$(basename "$MSVC_ROOT")\\include;${INCLUDE:-}"
export LIB="${MSVC_ROOT//\//\\}\\lib\\x64;${SDK_ROOT//\//\\}\\Lib\\${SDK_VER}\\um\\x64;${SDK_ROOT//\//\\}\\Lib\\${SDK_VER}\\ucrt\\x64"

# 方案 §4 的坑 1：rustup 代理在沙箱下静默失效，直接用 toolchain 里的 cargo
CARGO="$HOME/.rustup/toolchains/stable-x86_64-pc-windows-msvc/bin/cargo.exe"
[ -x "$CARGO" ] || { echo "[ERROR] 找不到 cargo：$CARGO" >&2; exit 1; }

PROFILE=debug
[ "${1:-}" = "release" ] && PROFILE=release

echo "MSVC : ${MSVC_ROOT##*/}"
echo "SDK  : $SDK_VER"
echo "PROF : $PROFILE"

cd "$(dirname "$0")/src-tauri"
# cargo build has no --debug flag: debug is the default profile.
[ "$PROFILE" = "release" ] && exec "$CARGO" build --release
exec "$CARGO" build
