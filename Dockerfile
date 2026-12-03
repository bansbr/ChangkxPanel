# changkx-panel - 自托管服务导航面板
FROM node:22-alpine

WORKDIR /app

# 先装依赖（利用 Docker 层缓存）
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

# 拷贝应用代码
COPY server.js ./
COPY src ./src
COPY public ./public

# 数据持久化目录（用户/服务/设置/会话都存在这里）
RUN mkdir -p /data
VOLUME ["/data"]

ENV NODE_ENV=production \
    PORT=23005 \
    CHANGKX_PANEL_DATA_DIR=/data

EXPOSE 23005

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:23005/api/bootstrap >/dev/null 2>&1 || exit 1

CMD ["node", "server.js"]
