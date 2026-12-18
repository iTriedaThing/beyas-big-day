@echo off
setlocal
cd /d "%~dp0" || exit /b 1
title Our Big Day - Local Planner
powershell.exe -NoProfile -Command "$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source; if (!$node) { $node = Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1 }; if (!$node) { Write-Error 'Install Node.js 22 or newer to run the planner.'; exit 1 }; & $node scripts/setup.mjs; if ($LASTEXITCODE) { exit 1 }; & $node scripts/serve.mjs; exit $LASTEXITCODE"
if errorlevel 1 pause
