FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3-minimal \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
COPY python/yt_dlp /opt/yt-dlp/yt_dlp
COPY bin/yt-dlp /usr/local/bin/yt-dlp
RUN chmod +x /usr/local/bin/yt-dlp && npm run build

ENV NODE_ENV=production
ENV YT_DLP_PATH=/usr/local/bin/yt-dlp
EXPOSE 3000
CMD ["node", "dist/boot.js"]
