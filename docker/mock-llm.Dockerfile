FROM python:3.13-alpine
RUN apk upgrade --no-cache
WORKDIR /app
COPY apps/mock-llm/ ./
EXPOSE 4001
CMD ["python3", "mock-llm-server.py"]
