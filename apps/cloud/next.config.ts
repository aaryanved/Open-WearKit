import type { NextConfig } from "next";

const config: NextConfig = {
  // PGlite loads a WebAssembly build of Postgres at runtime; don't bundle it.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
};

export default config;
