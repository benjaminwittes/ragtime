/**
 * `__RT_BUILD__` — the commit this site build was made from, short form, or `''`.
 *
 * Substituted by Vite's `define` (see `vite.config.ts`). Vitest runs without the
 * define, so a reader of it guards with `typeof` (`point.ts`, `siteBuild`).
 */
declare const __RT_BUILD__: string | undefined
