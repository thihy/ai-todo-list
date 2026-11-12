@echo off
REM scripts/release-win.cmd
REM
REM One-shot Windows release flow. Plain cmd.exe only (no PowerShell).
REM Run from the repo root on a Windows machine with Node 20+, pnpm 10+,
REM and MSVC build tools for the better-sqlite3 native rebuild.
REM
REM Steps, in order:
REM   1. pnpm install   - re-sync node_modules against the lockfile
REM   2. clean out/, dist/, node_modules/.cache/, .electron-vite/
REM   3. pnpm rebuild   - rebuild better-sqlite3 against the shipped Electron
REM   4. pnpm build     - electron-vite build, writes out/
REM   5. pnpm dist:win  - electron-builder for Windows (NSIS x64)
REM   6. generate-latest-yml.mjs - emit dist/latest.yml
REM   7. generate-sha256-sums.mjs - emit dist/SHA256SUMS.txt
REM
REM Usage:
REM   scripts\release-win.cmd
REM   scripts\release-win.cmd 1.1.0
REM
REM IMPORTANT: keep this file pure ASCII. Under an OEM code page (GBK on
REM zh-CN Windows) the cmd.exe label scanner mis-parses non-ASCII bytes,
REM which breaks "call :label" with "The system cannot find the batch label
REM specified". This script therefore uses no labels at all: every step
REM is inline and failures exit via "|| (echo ... & exit /b 1)".
REM
REM IMPORTANT: pnpm on Windows is a .cmd shim. A batch file that calls
REM another batch file without "call" never regains control, so every
REM pnpm invocation goes through "cmd /c" to run in a child shell.

setlocal EnableExtensions

cd /d "%~dp0\.."

set "VERSION=%~1"
if "%VERSION%"=="" (
    echo Using version from package.json
) else (
    echo Using version override: %VERSION%
)

echo.
echo --^> pnpm install
cmd /c pnpm install || (echo ERROR: pnpm install failed & exit /b 1)

echo.
echo --^> clean out/, dist/, caches
cmd /c "if exist out rmdir /s /q out & if exist dist rmdir /s /q dist & if exist node_modules\.cache rmdir /s /q node_modules\.cache & if exist .electron-vite rmdir /s /q .electron-vite" || (echo ERROR: clean failed & exit /b 1)

echo.
echo --^> pnpm rebuild (better-sqlite3 native)
cmd /c pnpm rebuild || (echo ERROR: pnpm rebuild failed & exit /b 1)

echo.
echo --^> pnpm build (electron-vite)
cmd /c pnpm build || (echo ERROR: pnpm build failed & exit /b 1)

echo.
echo --^> pnpm dist:win (electron-builder)
cmd /c pnpm dist:win || (echo ERROR: pnpm dist:win failed & exit /b 1)

set "INSTALLER="
for /f "delims=" %%I in ('dir /b /a-d "dist\ai-todo-list-Setup-*.exe" 2^>nul') do set "INSTALLER=dist\%%I"
if "%INSTALLER%"=="" (
    echo.
    echo ERROR: could not find ai-todo-list-Setup-*.exe under dist\
    echo Did pnpm dist:win actually produce an installer?
    exit /b 1
)

echo.
echo --^> generate-latest-yml.mjs
node scripts\generate-latest-yml.mjs "%INSTALLER%" %VERSION% || (echo ERROR: generate-latest-yml.mjs failed & exit /b 1)

echo.
echo --^> generate-sha256-sums.mjs
node scripts\generate-sha256-sums.mjs dist || (echo ERROR: generate-sha256-sums.mjs failed & exit /b 1)

echo.
echo release artifacts ready under dist\
echo next: upload dist\ai-todo-list-Setup-*.exe, its .blockmap,
echo       dist\latest.yml and dist\SHA256SUMS.txt to the GitCode release
exit /b 0
