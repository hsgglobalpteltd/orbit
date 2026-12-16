import { ORBIT_APPS_REGISTRY, type OrbitAppDefinition } from '../../../../shared/lib/orbitApps';

export interface Employee {
  id: string;
  name: string;
  pin: string;
  roles: string[];
  hiddenApps?: string[];
  status?: string;
  driver_type?: string;
}

export interface UserSession {
  id: string;
  name: string;
  pin: string;
  roles: string[];
  hiddenApps?: string[];
  loginTimestamp: number;
}

export type AppRegistryItem = OrbitAppDefinition;

export const APP_REGISTRY: AppRegistryItem[] = ORBIT_APPS_REGISTRY;
