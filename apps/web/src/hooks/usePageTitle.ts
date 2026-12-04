import { useEffect } from 'react';

/** Sets the browser tab title to "<title> · InfraMatrix" (WCAG 2.4.2), or "InfraMatrix" when empty. */
export function usePageTitle(title?: string | null) {
  useEffect(() => {
    document.title = title ? `${title} · InfraMatrix` : 'InfraMatrix';
  }, [title]);
}
