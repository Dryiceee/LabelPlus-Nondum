// Updating the UXP plugin through Creative Cloud's plugin installer (UPIA), so
// that its own record has the version: it rewrites PS.json from that record
// whenever it installs or removes a plugin. A script started beforehand does the
// work, because Photoshop may stop the code driving the update.
//
// Windows: UPIA takes /install, and ignores --install with a success code. The
// plugin is not removed first (Photoshop holds its keyboard addon): the new
// version is loaded at Photoshop's next start.
//
// macOS: UPIA only loads a newer version at Photoshop's next start, unless the
// plugin is removed first: then Photoshop stops the old code and runs the new
// one within a second.
//
// The script reports only when the plugin is still running to read it: "restart"
// (the removal did not happen, the new version is loaded at the next start) or
// "failed" (nothing changed). Once the plugin is removed, the script is on its
// own: it tries again, then installs the files prepared in fallback/ by hand,
// which takes effect at the next start.
//
// The Windows script holds no path that could need another code page than cmd's:
// it finds its folder through %~dp0 and the rest through %APPDATA%.

export const UPDATE_FOLDER = "update";
export const UPDATE_PACKAGE = "package.ccx";
export const UPDATE_STARTED = "started";
export const UPDATE_STATUS = "status";
export const UPDATE_FALLBACK = "fallback";
export const UPDATE_REGISTRY = "PS.json";
export const UPDATE_STATUS_RESTART = "restart";
export const UPDATE_STATUS_FAILED = "failed";
export const UPDATE_SCRIPT_MAC = "labelplus-update.sh";
export const UPDATE_SCRIPT_WINDOWS = "labelplus-update.cmd";
// The plugin's storage under %APPDATA%, where the update folder is: the same
// folder as getStorageRoot() in uxp-src/host/files.js (testUxpUpdateScript.js)
export const STORAGE_FOLDER_WINDOWS = "LabelPlus-Nondum\\UXP";

const INSTALL_ATTEMPTS = 3;

const shellQuote = (value) => "'" + String(value).replace(/'/g, "'\\''") + "'";

export const buildMacUpdateScript = ({ upia, pluginName, pluginFolder, pluginsFolder, registry }) => [
  "#!/bin/sh",
  'HERE="$(cd "$(dirname "$0")" && pwd)"',
  "UPIA=" + shellQuote(upia),
  // The installer's exit code does not tell: a failure can still exit with 0
  'passed() { [ "$1" -eq 0 ] && ! grep -qi fail "$2"; }',
  'install() { "$UPIA" --install "$HERE/' + UPDATE_PACKAGE + '" > "$HERE/install.log" 2>&1; passed $? "$HERE/install.log"; }',
  'echo started > "$HERE/' + UPDATE_STARTED + '"',
  '"$UPIA" --remove ' + shellQuote(pluginName) + ' > "$HERE/remove.log" 2>&1',
  'if ! passed $? "$HERE/remove.log"; then',
  '  if install; then echo ' + UPDATE_STATUS_RESTART + ' > "$HERE/' + UPDATE_STATUS + '"; else echo ' + UPDATE_STATUS_FAILED + ' > "$HERE/' + UPDATE_STATUS + '"; fi',
  "  exit 0",
  "fi",
  "attempt=0",
  "while [ $attempt -lt " + INSTALL_ATTEMPTS + " ]; do",
  "  attempt=$((attempt + 1))",
  "  if install; then exit 0; fi",
  "  sleep 2",
  "done",
  'cp -R "$HERE/' + UPDATE_FALLBACK + "/" + pluginFolder + '" ' + shellQuote(pluginsFolder) + "/ && cp \"$HERE/" + UPDATE_FALLBACK + "/" + UPDATE_REGISTRY + '" ' + shellQuote(registry),
  "",
].join("\n");

// Use environment variables for every user path: cmd's code page must not
// corrupt it. Both checks run in Windows PowerShell 5.1 without Get-FileHash.
const windowsRemovedCheck = [
  "$ErrorActionPreference='Stop'; try {",
  "$file=Join-Path $env:APPDATA 'Adobe\\UXP\\PluginsInfo\\v1\\PS.json';",
  "if(Test-Path -LiteralPath $file){$registry=[IO.File]::ReadAllText($file)|ConvertFrom-Json;",
  "if(@($registry.plugins|Where-Object {$_.pluginId -eq 'com.dryiceee.labelplus-nondum'}).Count){exit 1}}; exit 0",
  "} catch {exit 1}",
].join(" ");

const windowsInstalledCheck = [
  "$ErrorActionPreference='Stop'; try {",
  "$source=Join-Path $env:HERE ('fallback\\'+$env:TYPER_UPDATE_PLUGIN);",
  "$manifest=[IO.File]::ReadAllText((Join-Path $source 'manifest.json'))|ConvertFrom-Json;",
  "$registry=[IO.File]::ReadAllText((Join-Path $env:APPDATA 'Adobe\\UXP\\PluginsInfo\\v1\\PS.json'))|ConvertFrom-Json;",
  "$entry=@($registry.plugins|Where-Object {$_.pluginId -eq $manifest.id -and $_.versionString -eq $manifest.version -and $_.status -eq 'enabled' -and $_.type -eq 'uxp'});",
  "if($entry.Count -ne 1){throw 'Updated plugin is not registered'};",
  // Creative Cloud installs for the user, or under Program Files in a folder
  // named after the user. Photoshop does not resolve forward slashes here.
  "$path=[string]$entry[0].path; $suffix='\\External\\'+$env:TYPER_UPDATE_PLUGIN;",
  "if($path -ceq ('$localPlugins'+$suffix)){$target=Join-Path $env:APPDATA ('Adobe\\UXP\\Plugins'+$suffix)}",
  "elseif($path -cmatch ('^\\$systemPlugins\\\\[^\\\\/]+'+[regex]::Escape($suffix)+'$') -and $path -notmatch '\\.\\.\\\\'){$target=Join-Path $env:CommonProgramW6432 ('Adobe\\UXP\\Plugins'+$path.Substring('$systemPlugins'.Length))}",
  "else{throw 'Updated plugin is registered in an unknown folder'};",
  "$expected=@(Get-ChildItem -LiteralPath $source -File -Recurse);",
  "if(@(Get-ChildItem -LiteralPath $target -File -Recurse).Count -ne $expected.Count){throw 'Incomplete installed plugin'};",
  // Enumerated FullName may expand an 8.3 parent path (RUNNER~1). Compare by
  // child names instead of slicing it using the unexpanded source length.
  "function Compare-PluginFiles($from,$to){foreach($item in Get-ChildItem -LiteralPath $from){$dest=Join-Path $to $item.Name;",
  "if($item.PSIsContainer){Compare-PluginFiles $item.FullName $dest}else{",
  "if([Convert]::ToBase64String([IO.File]::ReadAllBytes($item.FullName)) -cne [Convert]::ToBase64String([IO.File]::ReadAllBytes($dest))){throw 'Installed file differs from package'}}}};",
  "Compare-PluginFiles $source $target; exit 0",
  "} catch {Write-Output $_.Exception.Message; exit 1}",
].join(" ");

export const buildWindowsUpdateScript = ({ upia, pluginFolder }) => [
  "@echo off",
  "setlocal",
  'set "HERE=%~dp0"',
  'set "UPIA=' + upia + '"',
  'set "TYPER_UPDATE_PLUGIN=' + pluginFolder + '"',
  'echo started> "%HERE%' + UPDATE_STARTED + '"',
  "set ATTEMPT=0",
  ":install",
  "set /A ATTEMPT+=1",
  'call "%UPIA%" /install "%HERE%' + UPDATE_PACKAGE + '" > "%HERE%install.log" 2>&1',
  "if errorlevel 1 goto install_failed",
  'findstr /I "fail" "%HERE%install.log" >nul',
  "if not errorlevel 1 goto install_failed",
  "call :verify",
  "if not errorlevel 1 goto restart",
  ":install_failed",
  // The plugin is still registered: its own code reads the status and installs
  // the package by hand. Otherwise nothing is left to do it but this script.
  "call :removed",
  "if errorlevel 1 goto report_failed",
  "if %ATTEMPT% GEQ " + INSTALL_ATTEMPTS + " goto fallback",
  // timeout refuses to run without a console
  "ping -n 3 127.0.0.1 >nul",
  "goto install",
  ":fallback",
  'xcopy /E /I /Y /Q "%HERE%' + UPDATE_FALLBACK + "\\" + pluginFolder + '" "%APPDATA%\\Adobe\\UXP\\Plugins\\External\\' + pluginFolder + '\\" >nul',
  "if errorlevel 1 goto report_failed",
  'copy /Y "%HERE%' + UPDATE_FALLBACK + "\\" + UPDATE_REGISTRY + '" "%APPDATA%\\Adobe\\UXP\\PluginsInfo\\v1\\PS.json" >nul',
  "if errorlevel 1 goto report_failed",
  "call :verify",
  "if errorlevel 1 goto report_failed",
  ":restart",
  "echo " + UPDATE_STATUS_RESTART + '> "%HERE%' + UPDATE_STATUS + '"',
  "goto end",
  ":report_failed",
  "echo " + UPDATE_STATUS_FAILED + '> "%HERE%' + UPDATE_STATUS + '"',
  ":end",
  "endlocal",
  "exit /b 0",
  ":removed",
  '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "' + windowsRemovedCheck + '"',
  "exit /b %errorlevel%",
  ":verify",
  '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "' + windowsInstalledCheck + '" >> "%HERE%verify.log" 2>&1',
  "exit /b %errorlevel%",
  "",
].join("\r\n");

// The command that starts the script in the background. Photoshop would wait
// for it otherwise, with its main thread held.
export const macUpdateCommand = (scriptPath) => "( sh " + shellQuote(scriptPath) + " ) >/dev/null 2>&1 &";
export const windowsUpdateCommand = () => 'start "" /B cmd /c "%APPDATA%\\' + STORAGE_FOLDER_WINDOWS + "\\" + UPDATE_FOLDER + "\\" + UPDATE_SCRIPT_WINDOWS + '"';
