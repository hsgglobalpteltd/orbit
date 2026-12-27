export interface OrbitAppDefinition {
  id: string;
  label: string;
  description: string;
  moduleCode: string;
  path: string;
  roles: string[];
  themeColor: string;
  bgLight: string;
  glowColor: string;
  iconName: 'Package' | 'Truck' | 'ShoppingBag';
}

export const ORBIT_APPS_REGISTRY: OrbitAppDefinition[] = [
  {
    id: 'picker',
    label: 'Picker App',
    description: 'Pick warehouse orders & prepare goods',
    moduleCode: 'Picker-App',
    path: '/picker-app',
    roles: ['picker', 'warehouse'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'Package',
  },
  {
    id: 'driver',
    label: 'Driver App',
    description: 'Delivery routing, POD & return collection',
    moduleCode: 'Driver-App',
    path: '/driver-app',
    roles: ['driver', 'warehouse', 'admin'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'Truck',
  },
  {
    id: 'tiktok',
    label: 'TikTok App',
    description: 'TikTok picking verification, packing & AWB scan',
    moduleCode: 'Tiktok-App',
    path: '/tiktok-app',
    roles: ['picker', 'warehouse', 'tiktok', 'admin'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'ShoppingBag',
  },
];
