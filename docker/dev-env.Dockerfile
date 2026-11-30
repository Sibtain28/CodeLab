FROM node:22-alpine

# Install essential development utilities, build tools, python, git, and bash
RUN apk add --no-cache \
    bash \
    coreutils \
    git \
    python3 \
    py3-pip \
    build-base \
    curl \
    findutils \
    grep

# Reconfigure non-root developer user with UID 1000
RUN id node 2>/dev/null && deluser node 2>/dev/null || true
RUN addgroup -g 1000 developer 2>/dev/null || true && \
    adduser -D -u 1000 -G developer -s /bin/bash developer 2>/dev/null || true && \
    mkdir -p /workspace /home/developer && \
    chown -R 1000:1000 /workspace /home/developer

ENV HOME=/home/developer
ENV PATH="/home/developer/.local/bin:/usr/local/bin:/usr/bin:/bin"
WORKDIR /workspace
USER 1000:1000

CMD ["/bin/bash"]
