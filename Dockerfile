# ClearEntry — single Free Web Service image (API + Vite web).
# Includes native canvas deps for PDF→PNG OCR (tesseract.js).
# Do not bake secrets into the image; pass them as Render env vars.
# npm workspaces hoist deps to /app/node_modules — do not COPY nested
# workspace node_modules paths (they often do not exist after npm ci).

FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    python3 \
    make \
    g++ \
    pkg-config \
    libcairo2-dev \
    libpango1.0-dev \
    libjpeg62-turbo-dev \
    libgif-dev \
    librsvg2-dev \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci

FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG APP_BUILD_ID=local
ARG APP_BUILD_DATE
ARG APP_CHANNEL=beta
ENV APP_BUILD_ID=$APP_BUILD_ID
ENV APP_BUILD_DATE=$APP_BUILD_DATE
ENV APP_CHANNEL=$APP_CHANNEL
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    python3 \
    make \
    g++ \
    pkg-config \
    libcairo2-dev \
    libpango1.0-dev \
    libjpeg62-turbo-dev \
    libgif-dev \
    librsvg2-dev \
  && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# API/web tsc still has pre-existing errors on main (CI typecheck is
# continue-on-error). Runtime uses tsx; serve Vite dist from the API image.
RUN npm run build -w @clearentry/shared \
  && npm exec -w @clearentry/web -- vite build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV SERVE_WEB=true
ENV APP_CHANNEL=beta
# Free Web Service ~512Mi: raise V8 old-space above the ~256Mi default so
# Find Matches can hold one USITC edition index without immediate OOM/502.
ENV NODE_OPTIONS=--max-old-space-size=420
# Default Dockerfile hints; Render dashboard env overrides for Free smoke.
ENV DATABASE_PROVIDER=sqlite
ENV STORAGE_PROVIDER=local
ARG APP_BUILD_ID=local
ARG APP_BUILD_DATE
ENV APP_BUILD_ID=$APP_BUILD_ID
ENV APP_BUILD_DATE=$APP_BUILD_DATE
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libcairo2 \
    libpango-1.0-0 \
    libpangocairo-1.0-0 \
    libjpeg62-turbo \
    libgif7 \
    librsvg2-2 \
    fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --uid 10001 --create-home clearentry
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY apps/api ./apps/api
COPY packages/shared ./packages/shared
COPY scripts ./scripts
COPY --from=build /app/apps/web/dist ./apps/web/dist
# Ensure sqlite/local storage paths exist for Free smoke (ephemeral).
RUN mkdir -p storage/documents \
  && chown -R clearentry:clearentry /app
USER clearentry
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Boot migrate: SQLite for local/Free smoke; Postgres schema when DATABASE_PROVIDER=postgres (beta).
CMD ["sh", "-c", "if [ \"$DATABASE_PROVIDER\" = \"postgres\" ]; then npm run db:migrate:postgres -w @clearentry/api; else npm run db:migrate -w @clearentry/api; fi && npm run start -w @clearentry/api"]
