FROM node:20.18.1-alpine3.20

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --chown=node:node server.js ./

USER node
EXPOSE 8080 9090

CMD ["node", "server.js"]
