import { useEffect, useRef } from "react";
import { usePeek } from "../components/peek.js";

/** THE MAP'S `onPeek` ON A PAGE WITH A PEEK (#1003): a card the map reads opens the page's panel, a `null` puts the page's own back. Undefined where the page has no peek.
 *  The peek's top is as of the latest render, and a close made this tick leaves `stack` old until the next one, so the next read is a push either way. */
export function useMapPeek(): ((id: string | null) => void) | undefined {
  const peek = usePeek();
  const top = useRef<string | undefined>(undefined);
  top.current = peek?.stack.at(-1);
  const closed = useRef(false);
  useEffect(() => { closed.current = false; });
  if (!peek) return undefined;
  return (id) => { if (id === null) { closed.current = true; peek.close(); } else if (closed.current || top.current !== id) peek.push(id); };
}
