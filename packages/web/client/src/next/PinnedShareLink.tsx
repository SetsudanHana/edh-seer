import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { linkWithSearch } from "../lib/share-link.js";

/** Hands `children` the share link as the CURRENT address makes it: the `?plan=` the page holds now, not the one it held at analysis (#1925). */
export function PinnedShareLink({ link, children }: { link: string | null; children: (link: string | null) => ReactNode }): React.JSX.Element {
  const { pathname, search } = useLocation();
  return <>{children(link === null ? null : linkWithSearch(link, pathname, search))}</>;
}
