FROM oven/bun:1.4.4-debian

WORKDIR /app
COPY proxy.ts /app/proxy.ts
USER 1000:1000
EXPOSE 8080
CMD ["bun", "/app/proxy.ts"]
