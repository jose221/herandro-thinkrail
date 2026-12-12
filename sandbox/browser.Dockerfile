FROM debian:bookworm-slim

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl chromium fonts-liberation socat \
	&& rm -rf /var/lib/apt/lists/* \
	&& useradd --uid 1000 --create-home --home-dir /home/browser --shell /bin/sh browser

COPY browser-entry.sh /usr/local/bin/browser-entry.sh
RUN chmod +x /usr/local/bin/browser-entry.sh

USER 1000:1000
WORKDIR /home/browser
ENV HOME=/tmp
ENTRYPOINT ["/usr/local/bin/browser-entry.sh", "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-address=0.0.0.0", "--remote-debugging-port=9222", "--user-data-dir=/tmp/chromium", "--window-size=1280,800", "--hide-scrollbars"]
CMD ["about:blank"]
