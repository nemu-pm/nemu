import { useEffect, useRef, useState } from "react";
import { registerMobileAiConsentPresenter } from "./mobileAiConsent";

/** Presents the one-time AI notice from this host: `visible` while it asks, `settle` answers. */
export function useMobileAiConsentPresenter() {
  const [visible, setVisible] = useState(false);
  const resolveRef = useRef<((accepted: boolean) => void) | null>(null);

  useEffect(
    () =>
      registerMobileAiConsentPresenter(
        () =>
          new Promise<boolean>((resolve) => {
            resolveRef.current = resolve;
            setVisible(true);
          }),
      ),
    [],
  );

  const settle = (accepted: boolean) => {
    resolveRef.current?.(accepted);
    resolveRef.current = null;
    setVisible(false);
  };

  return { visible, settle };
}
