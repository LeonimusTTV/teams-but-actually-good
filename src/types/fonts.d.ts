/**
 * TypeScript declaration for font imports
 * When using esbuild with --loader:.woff2=dataurl,
 * font files are imported as base64 data URL strings
 */
declare module "*.woff2" {
  const content: string;
  export default content;
}
