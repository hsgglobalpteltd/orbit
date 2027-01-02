import React, { useState } from 'react';
import { ActionIcon, Flex } from '@mantine/core';
import {
  IconArrowsExchange,
  IconBox,
  IconChecklist,
  IconMenu2,
} from '@tabler/icons-react';
import { AppDrawer, type AppDrawerItem } from '../../core/ui/AppDrawer';
import { Footer } from '../../core/ui/Footer';
import { Header } from '../../core/ui/Header';
import { ManageStockView } from './ManageStockView';
import { InventoryView } from './InventoryView';
import { StockTakeView } from './StockTakeView';
import { useAuth } from '../../core/context/AuthContext';
import { UnderConstructionView } from '../../../../shared/components/UnderConstructionView';
import { isBlockedUnderConstruction } from '../../../../shared/lib/underConstruction';

type WarehouseTab = 'manage_stock' | 'inventory' | 'stock_take';

const TAB_TITLES: Record<WarehouseTab, string> = {
  manage_stock: 'Manage Stock',
  inventory: 'Inventory',
  stock_take: 'Stock Take',
};

const TAB_PAGE_KEYS: Record<WarehouseTab, string> = {
  manage_stock: 'oa:Warehouse-App:manage-stock',
  inventory: 'oa:Warehouse-App:inventory',
  stock_take: 'oa:Warehouse-App:stock-take',
};

export const WarehouseApp: React.FC<{ onBack: () => void; liveKeys?: string[] }> = ({
  onBack,
  liveKeys,
}) => {
  const { currentUser } = useAuth();
  const [activeTab, setActiveTab] = useState<WarehouseTab>('manage_stock');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const drawerItems: AppDrawerItem[] = [
    {
      id: 'manage_stock',
      label: 'Manage Stock',
      icon: (
        <IconArrowsExchange
          size={20}
          stroke={1.8}
          color={activeTab === 'manage_stock' ? '#166534' : '#475569'}
        />
      ),
      active: activeTab === 'manage_stock',
      onClick: () => setActiveTab('manage_stock'),
    },
    {
      id: 'inventory',
      label: 'Inventory',
      icon: (
        <IconBox
          size={20}
          stroke={1.8}
          color={activeTab === 'inventory' ? '#166534' : '#475569'}
        />
      ),
      active: activeTab === 'inventory',
      onClick: () => setActiveTab('inventory'),
    },
    {
      id: 'stock_take',
      label: 'Stock Take',
      icon: (
        <IconChecklist
          size={20}
          stroke={1.8}
          color={activeTab === 'stock_take' ? '#166534' : '#475569'}
        />
      ),
      active: activeTab === 'stock_take',
      onClick: () => setActiveTab('stock_take'),
    },
  ];

  return (
    <Flex direction="column" h="100%" w="100%" bg="#F8FAFC" style={{ userSelect: 'none' }}>
      <Header
        title={TAB_TITLES[activeTab]}
        leftAction={
          <ActionIcon
            variant="transparent"
            c="#FFFFFF"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
          >
            <IconMenu2 size={20} stroke={2.2} />
          </ActionIcon>
        }
        onRefresh={() => setRefreshSignal((n) => n + 1)}
      />

      {isBlockedUnderConstruction(
        liveKeys,
        'app:OA',
        TAB_PAGE_KEYS[activeTab],
        currentUser?.roles,
        'oa:Warehouse-App'
      ) ? (
        <UnderConstructionView />
      ) : activeTab === 'manage_stock' ? (
        <ManageStockView refreshSignal={refreshSignal} />
      ) : activeTab === 'inventory' ? (
        <InventoryView refreshSignal={refreshSignal} />
      ) : (
        <StockTakeView refreshSignal={refreshSignal} />
      )}

      <Footer showWelcome={false} showLogout={false} />

      <AppDrawer
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        items={drawerItems}
        exitLabel="Exit App"
        onExit={onBack}
      />
    </Flex>
  );
};
