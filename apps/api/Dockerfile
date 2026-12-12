FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci -w apps/api --include-workspace-root=false
COPY apps/api apps/api
RUN npm run build -w apps/api && npm prune --omit=dev -w apps/api

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production MODEL_CACHE_DIR=/models UPLOAD_DIR=/data/uploads
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/package.json ./apps/api/
WORKDIR /app/apps/api
# Bake the embedding model into the image so the first start doesn't download it.
RUN node -e "import('@huggingface/transformers').then(async ({env,pipeline}) => { env.cacheDir='/models'; await pipeline('feature-extraction','Xenova/bge-small-en-v1.5',{dtype:'q8'}); })"
EXPOSE 4000
CMD ["node", "dist/index.js"]
