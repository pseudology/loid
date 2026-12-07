ARG GOLANG_VERSION=1.23.4
ARG PYTHON_VERSION=3.12.8
ARG GATEWAY_HOOK=director

FROM golang:${GOLANG_VERSION}-alpine AS gateway-builder
ARG GATEWAY_HOOK
ENV CGO_ENABLED=0
WORKDIR /src
COPY gateway/ ./
RUN case "${GATEWAY_HOOK}" in \
      director) go build -trimpath -ldflags="-s -w" -o /out/gateway . ;; \
      rewrite)  go build -trimpath -ldflags="-s -w" -tags rewrite -o /out/gateway . ;; \
      *) echo "unsupported GATEWAY_HOOK: ${GATEWAY_HOOK}" >&2; exit 1 ;; \
    esac

FROM python:${PYTHON_VERSION}-slim
RUN useradd --uid 10001 --no-create-home fernwood
WORKDIR /app
COPY service/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY service/ ./
COPY entrypoint.sh ./entrypoint.sh
RUN chmod 755 /app/entrypoint.sh
COPY --from=gateway-builder /out/gateway /usr/local/bin/gateway
USER fernwood
EXPOSE 8080 9090
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=2).status == 200 else 1)"
ENTRYPOINT ["/app/entrypoint.sh"]
