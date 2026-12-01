FROM node:26-alpine
RUN apk upgrade --no-cache
WORKDIR /app
COPY apps/listing-source/ ./
EXPOSE 4002
CMD ["node", "listing-source-server.mjs"]
