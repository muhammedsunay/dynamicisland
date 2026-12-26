# IslandHelper.exe'yi derler. Ek SDK gerekmez: Windows ile gelen .NET Framework 4.x C# derleyicisi ve
# System32\WinMetadata altındaki Windows Runtime tanımları kullanılır.
#   Kullanım: npm run build:helper
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$refs = @('System.Runtime.dll', 'System.Runtime.InteropServices.WindowsRuntime.dll', 'System.Threading.Tasks.dll', 'System.Management.dll') |
    ForEach-Object { Join-Path $fw $_ }
$refs += Get-ChildItem (Join-Path $env:WINDIR 'System32\WinMetadata\*.winmd') | ForEach-Object FullName

$out = Join-Path $here 'IslandHelper.exe'
& (Join-Path $fw 'csc.exe') /nologo /optimize+ /target:exe /platform:anycpu /utf8output "/out:$out" ($refs | ForEach-Object { "/r:$_" }) (Join-Path $here 'IslandHelper.cs')
if ($LASTEXITCODE -ne 0) { throw "IslandHelper derlenemedi" }
Write-Host "Derlendi: $out ($((Get-Item $out).Length) bayt)"
