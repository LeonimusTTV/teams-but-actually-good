import * as React from "react";

/**
 * Renders an SVG as a CSS mask filled with `currentColor`, so the icon
 * follows the surrounding text color (light, dark and high contrast themes).
 */
export default function createIcon(
  svgUrl: string,
  createElement: typeof React.createElement,
  size: string = "17px",
) {
  // esbuild's dataurl loader keeps SVG as raw text: its quotes would close url("...")
  // and "#" (e.g. fill="#000") would be read as a URL fragment
  const safeUrl = svgUrl.replace(/"/g, "%22").replace(/#/g, "%23");
  const mask = `url("${safeUrl}") center / contain no-repeat`;
  return createElement("span", {
    style: {
      display: "inline-block",
      flexShrink: 0,
      width: size,
      height: size,
      backgroundColor: "currentColor",
      mask,
      WebkitMask: mask,
    },
    "aria-hidden": "true",
  });
}
