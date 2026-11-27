@echo off
rem Double-click: adds every image in photos-inbox\ to the Photo album (asks caption, place, date for each).
cd /d "%~dp0"
if not exist photos-inbox mkdir photos-inbox
call npm run add-photo --silent
echo.
pause
