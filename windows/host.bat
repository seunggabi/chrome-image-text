@echo off
rem chrome-image-text native messaging host launcher.
rem The browser starts this file through cmd.exe with stdin and stdout connected to pipes.
rem Only the OCR host may write to stdout, so keep this file ASCII, BOM-free and echo-free.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0host.ps1" %*
