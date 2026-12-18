import archivoUrl from "../../extension/fonts/archivo-latin.woff2";
import brandStyles from "./brand.css";
import { injectStyles } from "../utils/styles";

/**
 * Injects the brand tokens and the Archivo font.
 * Teams' CSP allows `font-src data:` but not extension URLs, so the font is
 * bundled as a data URL (licence: extension/fonts/OFL.txt).
 */
export function injectBrandStyles(): void {
  injectStyles(
    `@font-face {
  font-family: "TBAG Archivo";
  font-style: normal;
  font-weight: 100 900;
  font-display: swap;
  src: url("${archivoUrl}") format("woff2");
}
${brandStyles}`,
    "tbg-brand-styles",
  );
}
