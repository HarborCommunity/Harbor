import * as looks from "../../src/lib/logo-look.ts";
import { evaluateModule } from "./module-dom.ts";

type Memory = {
  peekLogo: (src: string, onDark: boolean) => unknown;
  settleLogo?: (src: string, onDark: boolean) => Promise<unknown>;
};

const plain: Memory = { peekLogo: (src) => ({ src, look: null }) };

/** The real logo of a title as mocks for `evaluateModule`; without a memory every logo is drawn as it comes. */
export function titleLogoParts(memory: Memory = plain): Record<string, Record<string, any>> {
  const settled = evaluateModule("src/lib/use-settled-logo.ts", {
    "@/lib/logo-look-memory": memory,
  });
  return {
    "@/lib/use-settled-logo": settled,
    "@/components/title-logo": evaluateModule("src/components/title-logo.tsx", {
      "@/lib/logo-look": looks,
      "@/lib/use-settled-logo": settled,
      "./title-logo.css": {},
    }),
  };
}

/** A page without a screen has no sizes to watch. */
export class NoSizes {
  observe() {}
  disconnect() {}
}
