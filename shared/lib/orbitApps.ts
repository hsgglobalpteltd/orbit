export interface OrbitAppPageDefinition {
  key: string;
  label: string;
}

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
  iconName: 'Package' | 'Truck' | 'ShoppingBag' | 'BuildingWarehouse';
  pages: OrbitAppPageDefinition[];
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
    pages: [
      { key: 'pending', label: 'Pending' },
      { key: 'goods-ready', label: 'Goods Ready' },
      { key: 'complete', label: 'Complete' },
    ],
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
    pages: [
      { key: 'map', label: 'Route Map' },
      { key: 'deliver-order', label: 'Deliver Order' },
      { key: 'collect', label: 'Collect Return' },
      { key: 'complete', label: 'Complete' },
      { key: 'plan-route', label: 'Plan Route' },
      { key: 'tiktok-recovery', label: 'TikTok Recovery' },
    ],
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
    pages: [
      { key: 'pick-pack', label: 'Pick & Pack' },
      { key: 'packed-list', label: 'Packed List' },
      { key: 'recovery', label: 'Recovery' },
      { key: 'shop-summary', label: 'Shop Summary' },
    ],
  },
  {
    id: 'warehouse',
    label: 'Warehouse App',
    description: 'Manage stock, live inventory & collaborative stock take',
    moduleCode: 'Warehouse-App',
    path: '/warehouse-app',
    roles: ['warehouse', 'picker', 'admin'],
    themeColor: '#166534',
    bgLight: '#DCFCE7',
    glowColor: 'rgba(22, 101, 52, 0.15)',
    iconName: 'BuildingWarehouse',
    pages: [
      { key: 'manage-stock', label: 'Manage Stock' },
      { key: 'inventory', label: 'Inventory' },
      { key: 'stock-take', label: 'Stock Take' },
    ],
  },
];
