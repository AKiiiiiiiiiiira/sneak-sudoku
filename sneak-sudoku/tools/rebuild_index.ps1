# rebuild_index.ps1 -- stand-in for tools/build_index.py on machines without Python.
#
# Regenerates ui/index.html from ui/index.template.html (+ ui/parts/*). It does NOT
# re-read puzzles/ or i18n/locale/: it re-uses the puzzle set and i18n packs already
# inlined in the current ui/index.html. So use it after editing the TEMPLATE or its
# PARTS (CSS / JS / markup); when puzzles/ or i18n/locale/ change, run the real
# tools/build_index.py instead.
#
# Include syntax (must match tools/build_index.py): a line that contains only
#     /*__INCLUDE:parts/<file>__*/
# is replaced by that file's text (relative to ui/). Includes may nest.
#
# Usage:  powershell -ExecutionPolicy Bypass -File tools\rebuild_index.ps1 [-Out <path>]
param([string]$Out = '')
$ui  = Join-Path (Split-Path -Parent $PSScriptRoot) 'ui'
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

$tpl = [IO.File]::ReadAllText("$ui\index.template.html", $enc).Replace("`r`n", "`n")
$tpl = Resolve-Includes $tpl 0
$old = [IO.File]::ReadAllText("$ui\index.html", $enc)

$mp = [regex]::Match($old, '(?s)var PUZZLES = (\[.*?\r?\n\]);')
$mi = [regex]::Match($old, 'var I18N_PACKS = (/\*__I18N__\*/ \{.*\});')
if (-not $mp.Success) { throw 'PUZZLES payload not found in current index.html' }
if (-not $mi.Success) { throw 'I18N payload not found in current index.html' }

$ph1 = '/*__PUZZLES__*/ []'
$ph2 = '/*__I18N__*/ {}'
if (-not $tpl.Contains($ph1)) { throw 'puzzle placeholder missing in template' }
if (-not $tpl.Contains($ph2)) { throw 'i18n placeholder missing in template' }

# git autocrlf may have checked index.html out with CRLF; the payload must be LF like build_index.py writes
$new = $tpl.Replace($ph1, $mp.Groups[1].Value.Replace("`r`n", "`n")).Replace($ph2, $mi.Groups[1].Value)
[IO.File]::WriteAllText($Out, $new, $enc)
'wrote {0}: {1} -> {2} chars' -f $Out, $old.Length, $new.Length
