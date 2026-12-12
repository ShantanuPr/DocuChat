function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing env var ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://docuchat:docuchat@localhost:5433/docuchat",
  jwtSecret: required("JWT_SECRET"),
  uploadDir: process.env.UPLOAD_DIR ?? "./uploads",
  modelCacheDir: process.env.MODEL_CACHE_DIR ?? "./.model-cache",
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 25),
  isProd: process.env.NODE_ENV === "production",
};
