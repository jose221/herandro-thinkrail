FROM oven/bun:1.4.5-debian

RUN apt-get update \
	&& apt-get install -y --no-install-recommends ca-certificates curl git nodejs npm procps openssh-client libnss-wrapper python3 chromium fonts-liberation \
	&& rm -rf /var/lib/apt/lists/* \
	&& mkdir -p /home/sandbox \
	&& chown 1000:1000 /home/sandbox \
	&& ln -s /usr/lib/$(uname -m)-linux-gnu/libnss_wrapper.so /usr/lib/libnss_wrapper.so \
	&& printf '%s\n' \
		'export PATH="/home/sandbox/bin:/home/sandbox/.local/bin:/home/sandbox/go/bin:/home/sandbox/.cargo/bin:/home/sandbox/.bun/bin:/home/sandbox/.npm-global/bin:$PATH"' \
		'export GOPATH="${GOPATH:-/home/sandbox/go}"' \
		'export GOBIN="${GOBIN:-/home/sandbox/go/bin}"' \
		'export npm_config_prefix="${npm_config_prefix:-/home/sandbox/.npm-global}"' \
		'export CARGO_HOME="${CARGO_HOME:-/home/sandbox/.cargo}"' \
		'export RUSTUP_HOME="${RUSTUP_HOME:-/home/sandbox/.rustup}"' \
		'export PIP_USER="${PIP_USER:-1}"' \
		'export PYTHONUSERBASE="${PYTHONUSERBASE:-/home/sandbox/.local}"' \
		'if [ -z "$(id -un 2>/dev/null)" ]; then PS1="sandbox@\\h:\\w\\$ "; fi' \
		> /etc/profile.d/thinkrail-sandbox.sh

USER 1000:1000
WORKDIR /workspace
ENV HOME=/home/sandbox
ENV CHROME_BIN=/usr/bin/chromium
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
