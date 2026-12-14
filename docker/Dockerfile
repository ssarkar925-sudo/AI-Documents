# Stage 1: Build server TypeScript and client Vite bundle
FROM node:24-slim AS builder

WORKDIR /app

COPY package.json ./
COPY server/package*.json ./server/
COPY client/package*.json ./client/

RUN npm --prefix server install && npm --prefix client install

COPY server ./server
COPY client ./client

RUN npm --prefix server run build && npm --prefix client run build

# Stage 2: Minimal production runtime
FROM node:24-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

COPY package.json ./
COPY server/package*.json ./server/

RUN npm --prefix server install --omit=dev

COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist

EXPOSE 3001

CMD ["node", "server/dist/index.js"]
