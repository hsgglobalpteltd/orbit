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
    moduleCode: 'app2-Picker',
    path: '/app2-picker',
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
    moduleCode: 'app3-Driver',
    path: '/app3-driver',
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
    moduleCode: 'tiktok',
    path: '/tiktok',
    roles: ['picker', 'warehouse', 'tiktok', 'admin'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'ShoppingBag',
  },
];
