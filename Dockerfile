FROM node:26
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN npm install -g @openai/codex@0.179.0 @anthropic-ai/claude-code@2.1.354 playwright@1.66.0 && playwright install --with-deps chromium webkit && chmod -R a+rX /opt/browsers && rm -rf /var/lib/apt/lists/*
USER node
RUN curl -fsSL https://antigravity.google/cli/install.sh -o /tmp/agy.sh && bash /tmp/agy.sh && ~/.local/bin/agy --version
USER root
RUN cp /home/node/.local/bin/agy /usr/local/bin/agy && mkdir /work && chown node:node /work
USER node
WORKDIR /work
RUN codex --version && claude --version && agy --version
