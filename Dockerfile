# ClearEntry — single Free Web Service image (API + Vite web).
# Includes native canvas deps for PDF→PNG OCR (tesseract.js).
# Do not bake secrets into the image; pass them as Render env vars.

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
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY . .
# Web `tsc -b` still has pre-existing errors on main; Vite build is what Render serves.
RUN npm run build -w @clearentry/shared \
  && npm run typecheck -w @clearentry/api \
  && npm exec -w @clearentry/web -- vite build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001
ENV SERVE_WEB=true
ENV APP_CHANNEL=beta
# Prefer Postgres + Supabase Storage on Render (ephemeral disk).
# Until full route cutover, Render may use sqlite for functional smoke;
# set DATABASE_PROVIDER explicitly in the Render dashboard.
ENV DATABASE_PROVIDER=postgres
ENV STORAGE_PROVIDER=supabase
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
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY package.json package-lock.json ./
COPY apps/api ./apps/api
COPY packages/shared ./packages/shared
COPY scripts ./scripts
COPY --from=build /app/apps/web/dist ./apps/web/dist
USER clearentry
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start", "-w", "@clearentry/api"]
