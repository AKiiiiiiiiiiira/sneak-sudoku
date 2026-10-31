# rebuild_index.ps1 -- stand-in for tools/build_index.py on machines without Python.
#
# Regenerates ui/index.html from ui/index.template.html (+ ui/parts/*) and the language
# packs in i18n/locale/*.json (same JSON text as build_index.py writes). It does NOT
# re-read puzzles/: the puzzle set already inlined in the current ui/index.html is
# re-used. When puzzles/ changes, run the real tools/build_index.py instead.
#
# Include syntax (must match tools/build_index.py): a line that contains only
#     /*__INCLUDE:parts/<file>__*/
# is replaced by that file's text (relative to ui/). Includes may nest.
#
# Usage:  powershell -ExecutionPolicy Bypass -File tools\rebuild_index.ps1 [-Out <path>]
param([string]$Out = '', [string]$LocaleDir = '')
$ui  = Join-Path (Split-Path -Parent $PSScriptRoot) 'ui'
if (-not $LocaleDir) { $LocaleDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'i18n\locale' }
$enc = New-Object System.Text.UTF8Encoding($false)
if (-not $Out) { $Out = "$ui\index.html" }

function Resolve-Includes([string]$text, [int]$depth) {
  if ($depth -gt 8) { throw 'include nesting too deep (cycle?)' }
  $re = [regex]'(?m)^[ \t]*/\*__INCLUDE:([A-Za-z0-9_./-]+)__\*/[ \t]*\n'
  return $re.Replace($text, {
    param($m)
    $p = Join-Path $ui $m.Groups[1].Value
    if (-not (Test-Path $p)) { throw "include not found: $($m.Groups[1].Value)" }
    $body = [IO.File]::ReadAllText($p, $enc).Replace("`r`n", "`n")
    if (-not $body.EndsWith("`n")) { $body += "`n" }
    return (Resolve-Includes $body ($depth + 1))
  })
}

# JSON string exactly as Python's json.dumps(ensure_ascii=False) writes it:
# escape backslash, quote and control characters; everything else stays raw UTF-8.
function JStr([string]$s) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  foreach ($ch in $s.ToCharArray()) {
    $c = [int]$ch
    if ($ch -eq '"') { [void]$sb.Append('\"') }
    elseif ($ch -eq '\') { [void]$sb.Append('\\') }
    elseif ($c -eq 10) { [void]$sb.Append('\n') }
    elseif ($c -eq 13) { [void]$sb.Append('\r') }
    elseif ($c -eq 9)  { [void]$sb.Append('\t') }
    elseif ($c -eq 8)  { [void]$sb.Append('\b') }
    elseif ($c -eq 12) { [void]$sb.Append('\f') }
    elseif ($c -lt 32) { [void]$sb.Append(('\u{0:x4}' -f $c)) }
    else { [void]$sb.Append($ch) }
  }
  [void]$sb.Append('"')
  return $sb.ToString()
}

# i18n packs: { "<lang>": { "<zh>": "<translation>", ... }, ... } for every locale file
# except zh-CN, in file-name order, keys in file order (= build_index.py load_i18n()).
function Build-I18n([string]$dir) {
  $parts = New-Object System.Collections.Generic.List[string]
  $files = @(Get-ChildItem (Join-Path $dir '*.json'))
  $names = [string[]]($files | ForEach-Object { $_.Name })
  [Array]::Sort($names, [StringComparer]::Ordinal)          # Python sorted(): ordinal order
  foreach ($f in ($names | ForEach-Object { Get-Item (Join-Path $dir $_) })) {
    if ($f.BaseName -eq 'zh-CN') { continue }
    $data = [IO.File]::ReadAllText($f.FullName, $enc) | ConvertFrom-Json
    if (-not $data.strings) { continue }
    $kv = New-Object System.Collections.Generic.List[string]
    foreach ($p in $data.strings.PSObject.Properties) { $kv.Add((JStr $p.Name) + ':' + (JStr ([string]$p.Value))) }
    if ($kv.Count -eq 0) { continue }
    $parts.Add((JStr $f.BaseName) + ':{' + ($kv -join ',') + '}')
  }
  return '{' + ($parts -join ',') + '}'
}

$tpl = [IO.File]::ReadAllText("$ui\index.template.html", $enc).Replace("`r`n", "`n")
$tpl = Resolve-Includes $tpl 0
$old = [IO.File]::ReadAllText("$ui\index.html", $enc)

$mp = [regex]::Match($old, '(?s)var PUZZLES = (\[.*?\r?\n\]);')
if (-not $mp.Success) { throw 'PUZZLES payload not found in current index.html' }
$i18n = '/*__I18N__*/ ' + (Build-I18n $LocaleDir)

$ph1 = '/*__PUZZLES__*/ []'
$ph2 = '/*__I18N__*/ {}'
if (-not $tpl.Contains($ph1)) { throw 'puzzle placeholder missing in template' }
if (-not $tpl.Contains($ph2)) { throw 'i18n placeholder missing in template' }

# git autocrlf may have checked index.html out with CRLF; the payload must be LF like build_index.py writes
$new = $tpl.Replace($ph1, $mp.Groups[1].Value.Replace("`r`n", "`n")).Replace($ph2, $i18n)
[IO.File]::WriteAllText($Out, $new, $enc)
'wrote {0}: {1} -> {2} chars' -f $Out, $old.Length, $new.Length
