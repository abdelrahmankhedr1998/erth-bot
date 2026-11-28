# Sticker bot container image. ffmpeg comes from the imageio-ffmpeg wheel.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8080

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .

EXPOSE 8080

# One worker keeps the in-memory sticker sessions consistent; threads keep the webhook responsive.
CMD exec gunicorn -w 1 --threads 8 --timeout 120 --graceful-timeout 30 -b 0.0.0.0:${PORT:-8080} bot:app
