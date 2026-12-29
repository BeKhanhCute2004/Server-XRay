FROM python:3.12-alpine AS base
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
FROM base AS service
COPY requirements.txt .
RUN sh -c 'mkdir -p /app/vendor && dd if=/dev/urandom of=/app/vendor/deps.bin bs=1M count=6 2>/dev/null'
COPY serve.py .
USER app
EXPOSE 8080
CMD ["python", "serve.py"]
FROM base AS resizer
COPY resizer.py .
CMD ["python", "resizer.py"]
FROM base AS shipper
COPY shipper.py .
CMD ["python", "shipper.py"]
