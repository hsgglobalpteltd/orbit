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

export interface AppRegistryItem {
  id: string;
  label: string;
  moduleCode: string;
  path: string;
  roles: string[];
  themeColor: string;
  bgLight: string;
  glowColor: string;
  iconName: string;
}

export const APP_REGISTRY: AppRegistryItem[] = [
  {
    id: 'picker',
    label: 'Picker',
    moduleCode: 'app2-Picker',
    path: '/app2-picker',
    roles: ['picker', 'warehouse'],
    themeColor: '#166534', // HSG Logo Green
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'Package'
  },
  {
    id: 'driver',
    label: 'Driver',
    moduleCode: 'app3-Driver',
    path: '/app3-driver',
    roles: ['driver', 'warehouse', 'admin'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'Truck'
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    moduleCode: 'tiktok',
    path: '/tiktok',
    roles: ['picker', 'warehouse', 'tiktok', 'admin'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'ShoppingBag'
  }
];
