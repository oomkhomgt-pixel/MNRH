@echo off
rem สำรองโฟลเดอร์ข้อมูลไปที่เก็บสำรอง — ข้อมูลเข้ารหัสอยู่แล้ว (ยกเว้น tokens.json ซึ่งเก็บแค่ค่าแฮช)
rem แก้ปลายทางให้เป็นที่เก็บของภาควิชา เช่น NAS หรือไดรฟ์แยก · Task Scheduler เรียกทุกวัน (WINDOWS.md ขั้นที่ 8)
set DEST=\\NAS-ORTHO\backup\mnrh-portfolio
robocopy "C:\mnrh\data" "%DEST%" /MIR /R:2 /W:10 /NP /LOG+:"C:\mnrh\logs\backup.log"
if %ERRORLEVEL% GEQ 8 exit /b 1
exit /b 0
