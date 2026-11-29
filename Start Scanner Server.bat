@echo off
rem Serves this folder to your phone over Wi-Fi. Keep this window open while scanning.
cd /d "%~dp0"
echo.
echo  Sticker Scanner - local server
echo  ------------------------------
echo  On your phone (same Wi-Fi), open:  http://YOUR-PC-IP:8000
echo  Your PC's IP address is one of these:
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do for /f "tokens=* delims= " %%b in ("%%a") do echo     http://%%b:8000
echo.
echo  If Windows asks about the firewall, click "Allow" (Private networks).
echo  Close this window to stop the server.
echo.
where py >nul 2>nul && (py -m http.server 8000 & goto :eof)
where python >nul 2>nul && (python -m http.server 8000 & goto :eof)
echo  Python was not found. Install "Python 3" from the Microsoft Store, then run this file again.
pause
