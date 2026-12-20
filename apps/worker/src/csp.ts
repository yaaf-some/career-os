/**
 * The app's Content-Security-Policy, kept apart from the middleware so the web build can import it
 * too: `vite preview` serves the e2e suite under this same policy (web/vite.config.ts), and the
 * suite fails on any console error, so a CSP violation fails CI.
 *
 * No inline script and no inline style. React sets `style={...}` through the CSSOM
 * (`element.style.setProperty`), which a CSP does not govern, so the app's custom-property
 * styles need no `'unsafe-inline'`. A `style="..."` attribute in markup or a `<style>` element
 * would be refused (web/src/__tests__/no-html-sinks.test.ts keeps index.html free of both).
 */
export const CSP = [
  "default-src 'self'",
  // `'wasm-unsafe-eval'` lets three's MeshoptDecoder compile its WebAssembly on the main
  // thread (meshopt-compressed models, ADR-051). It permits Wasm compilation only, never
  // JavaScript `eval`; `'unsafe-eval'` stays out.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  // `blob:` is required for `GLTFLoader` embedded `.glb` texture decoding (ADR-050).
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'none'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
