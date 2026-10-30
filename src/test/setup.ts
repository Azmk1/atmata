import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom implements scrolling APIs as no-ops or not at all; App resets the shared
// scroll container on navigation, so give it a callable target in tests.
if (!Element.prototype.scrollTo) {
  Object.defineProperty(Element.prototype, "scrollTo", {
    value: () => {},
    writable: true,
  });
}

afterEach(() => {
  cleanup();
});
