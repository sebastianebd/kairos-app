FROM node:22-alpine AS base
WORKDIR /app

# Instalar dependencias (incluye devDependencies necesarias para build, db:migrate y db:seed)
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# Construir Next.js para producción (compatible ARM64 y x86_64)
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# DATABASE_URL temporal solo durante `next build` (module evaluation de rutas API); no se guarda en la imagen final
RUN DATABASE_URL="postgres://build:build@127.0.0.1:5432/build" npm run build

# Imagen final de producción (mantiene drizzle/, src/db/ y tsx para db:migrate y db:seed)
FROM base AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/.next ./.next
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/next.config.ts ./next.config.ts
COPY --from=builder --chown=nextjs:nodejs /app/tsconfig.json ./tsconfig.json
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/src/db ./src/db
COPY --from=builder --chown=nextjs:nodejs /app/src/lib ./src/lib

USER nextjs
EXPOSE 3000

CMD ["npm", "start"]
