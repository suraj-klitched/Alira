# Stage 1: Build React 19 + Vite V3 Frontend
FROM node:22-slim AS v3-builder
WORKDIR /build
COPY src/package.json src/package-lock.json ./
RUN npm ci
COPY src/ ./
RUN npm run build

# Stage 2: Production Alira Runtime
FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip make g++ ca-certificates ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip3 install --no-cache-dir --break-system-packages ai-edge-litert==2.5.0 numpy
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js nsfw-worker.py ./
COPY public ./public
COPY --from=v3-builder /build/dist-v3 ./dist-v3
EXPOSE 3100
CMD ["node", "server.js"]
