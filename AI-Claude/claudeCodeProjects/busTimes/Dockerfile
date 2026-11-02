FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
# data/stops.json is bundled so the map has stops immediately after a cold start
COPY server ./server
COPY public ./public
COPY data ./data
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server/index.js"]
