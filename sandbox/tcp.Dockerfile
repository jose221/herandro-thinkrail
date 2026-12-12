FROM oven/bun:1.4.4-debian

WORKDIR /app
COPY tcp.ts /app/tcp.ts
USER 1000:1000
EXPOSE 9000
CMD ["bun", "/app/tcp.ts"]
