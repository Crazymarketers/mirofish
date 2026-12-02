/** wrangler bundles `.wasm` imports as compiled WebAssembly modules (see worker.ts). */
declare module "*.wasm" {
  const mod: WebAssembly.Module;
  export default mod;
}
