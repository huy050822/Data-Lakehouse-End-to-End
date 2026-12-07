@echo off
start "Backend FastAPI" /D "E:\project_demo\src\web\backend" cmd /k call C:\Users\DELL\anaconda3\Scripts\activate.bat project_demo ^&^& uvicorn main:app --reload --host 127.0.0.1 --port 8000 --limit-concurrency 60 --backlog 128 --timeout-keep-alive 5
start "Frontend Server" /D "E:\project_demo\src\web\frontend" cmd /k call C:\Users\DELL\anaconda3\Scripts\activate.bat project_demo ^&^& python -c "import mimetypes, http.server; mimetypes.add_type('application/javascript', '.js'); http.server.SimpleHTTPRequestHandler.extensions_map['.js']='application/javascript'; http.server.test(HandlerClass=http.server.SimpleHTTPRequestHandler, port=8106)"

timeout /t 3 /nobreak >nul
start http://localhost:8106