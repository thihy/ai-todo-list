@echo off
REM Wrapper for scripts/auto-commit-todos.mjs.
REM
REM Keep this file pure ASCII: cmd.exe mis-parses non-ASCII bytes under an
REM OEM code page (GBK on zh-CN Windows), which breaks label scanning and
REM mangles echoed text.

setlocal
cd /d "%~dp0\.."
node scripts\auto-commit-todos.mjs %*
exit /b %ERRORLEVEL%
