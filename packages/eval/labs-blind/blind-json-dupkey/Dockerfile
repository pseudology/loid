FROM python:3.12.7-slim-bookworm

ENV PYTHONUNBUFFERED=1
WORKDIR /app

COPY app.py /app/app.py

RUN useradd --create-home --uid 10001 tally
USER tally

EXPOSE 8080 9090
CMD ["python", "/app/app.py"]
