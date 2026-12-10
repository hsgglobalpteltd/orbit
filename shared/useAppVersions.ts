import { useEffect, useState } from "react";
import { cacheFirstFetch, readLocalCache } from "./local-cache";

export interface OrbitAppVersions {
  op_version: string;
  ot_version: string;
  oa_version: string;
}

const DEFAULT_VERSIONS: OrbitAppVersions = {
  op_version: "Orbit Panel - Demo Ver 26.1",
  ot_version: "Orbit Trade - Demo Ver 26.1",
  oa_version: "Orbit App - Demo Ver 26.1",
};

const WORKER_URL = "https://orbit.hsgglobalpteltd.workers.dev";

export function useOrbitAppVersions(): OrbitAppVersions {
  const [versions, setVersions] = useState<OrbitAppVersions>(
    () => readLocalCache<OrbitAppVersions>("orbit_app_versions") || DEFAULT_VERSIONS
  );

  useEffect(() => {
    let active = true;
    cacheFirstFetch<OrbitAppVersions>(
      "orbit_app_versions",
      async () => {
        const res = await fetch(`${WORKER_URL}/api/app-versions`);
        if (!res.ok) return DEFAULT_VERSIONS;
        const data = (await res.json().catch(() => ({}))) as Partial<OrbitAppVersions>;
        return {
          op_version: data.op_version || DEFAULT_VERSIONS.op_version,
          ot_version: data.ot_version || DEFAULT_VERSIONS.ot_version,
          oa_version: data.oa_version || DEFAULT_VERSIONS.oa_version,
        };
      },
      (fresh) => {
        if (active) setVersions(fresh);
      }
    )
      .then((v) => {
        if (active) setVersions(v);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return versions;
}
