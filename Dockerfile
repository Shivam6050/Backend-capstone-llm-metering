FROM node:22-alpine AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY shared/ /app/shared/
COPY src/services/measurement.ts /app/src/services/measurement.ts
COPY client/ ./
RUN npm run build

FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
COPY prisma/ ./prisma/
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
COPY scripts/ ./scripts/
COPY shared/ ./shared/
COPY --from=client-builder /app/client/dist ./client/dist
RUN npm run db:generate && npm run build:server

USER node
EXPOSE 3000
CMD ["sh", "-c", "npm run db:migrate && npm start"]
