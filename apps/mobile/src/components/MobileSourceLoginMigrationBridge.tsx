import { useEffect } from "react";
import { useMobileDataStore } from "@/data/mobileDataContext";
import { emitMobileDataChanged } from "@/data/mobileDataEvents";
import { migrateMobileSourceLogins } from "@/sources/mobileSourceLoginMigration";

/** Moves logins stored by older builds into their sources' own settings, once per profile. */
export function MobileSourceLoginMigrationBridge() {
  const store = useMobileDataStore();
  useEffect(() => {
    void migrateMobileSourceLogins({ store })
      .then((moved) => {
        if (moved > 0) emitMobileDataChanged("sourceSettings");
      })
      .catch(() => undefined);
  }, [store]);
  return null;
}
