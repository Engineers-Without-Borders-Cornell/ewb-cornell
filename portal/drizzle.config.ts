import { defineConfig } from "drizzle-kit";
export default defineConfig({ dialect: "sqlite", driver: "d1-http", schema: "./worker/db/schema.ts", out: "./migrations", casing: "snake_case" });
