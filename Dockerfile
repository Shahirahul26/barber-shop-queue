FROM node:24-bookworm-slim AS frontend-build
WORKDIR /final_frontend
COPY final_frontend/package.json final_frontend/package-lock.json ./
RUN npm ci
COPY final_frontend/angular.json final_frontend/tsconfig.json final_frontend/run-ng.mjs final_frontend/.postcssrc.json ./
COPY final_frontend/public ./public
COPY final_frontend/src ./src
COPY app/static/offline.html /app/static/offline.html
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
COPY --from=frontend-build /final_frontend/dist/groomnize/browser ./final_frontend/dist/groomnize/browser
RUN chmod +x /app/start.sh
EXPOSE 8000
CMD ["/app/start.sh"]
