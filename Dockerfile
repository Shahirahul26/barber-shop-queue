FROM node:24-bookworm-slim AS frontend-build
WORKDIR /frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN npm exec --yes --package=pnpm@11.25.0 -- pnpm install --frozen-lockfile
COPY frontend/angular.json frontend/tsconfig.json frontend/run-ng.mjs frontend/.postcssrc.json ./
COPY frontend/src ./src
COPY app/static/offline.html /app/static/offline.html
RUN npm exec --yes --package=pnpm@11.25.0 -- pnpm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
COPY --from=frontend-build /frontend/dist/groomnize/browser ./frontend/dist/groomnize/browser
RUN chmod +x /app/start.sh
EXPOSE 8000
CMD ["/app/start.sh"]
