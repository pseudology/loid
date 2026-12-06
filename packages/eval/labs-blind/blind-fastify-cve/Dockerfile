FROM node:22.23.5-alpine3.25

ARG FASTIFY_EXPRESS_VERSION=4.0.13

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
RUN if [ "$FASTIFY_EXPRESS_VERSION" != "4.0.13" ]; then \
      npm install --no-save --no-audit --no-fund @fastify/express@"$FASTIFY_EXPRESS_VERSION"; \
    fi
COPY app.js ./

RUN adduser -D appuser
USER appuser

EXPOSE 8080 9090
CMD ["node", "app.js"]
