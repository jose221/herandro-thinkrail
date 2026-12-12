FROM oven/bun:1.4.4-debian

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl git nodejs npm procps openssh-client libnss-wrapper \
	&& rm -rf /var/lib/apt/lists/* \
	&& mkdir -p /home/sandbox \
	&& chown 1000:1000 /home/sandbox \
	&& ln -s /usr/lib/$(uname -m)-linux-gnu/libnss_wrapper.so /usr/lib/libnss_wrapper.so

USER 1000:1000
WORKDIR /workspace
ENV HOME=/home/sandbox
