export function buildSeedGroceryDocument() {
  return {
    format: 'space-mango-document',
    version: '3.1',
    spaceId: 'spc_grocery_01',
    name: "John's Grocery Store",
    icon: 'groceries',
    theme: 'mango',
    remixable: true,
    entities: {
      ent_inventory: {
        slug: 'inventory',
        label: 'Inventory',
        fields: {
          fld_item_name: { slug: 'item_name', type: 'string', label: 'Item', required: true },
          fld_category: { slug: 'category', type: 'string', label: 'Category', options: ['Produce', 'Dairy', 'Pantry'] },
          fld_qty: { slug: 'qty_on_hand', type: 'number', label: 'In Stock', minimum: 0 },
          fld_expiry: { slug: 'expiry_date', type: 'date', label: 'Expiry Date' },
        },
      },
      ent_orders: {
        slug: 'supplier_orders',
        label: 'Supplier Orders',
        fields: {
          fld_supplier: { slug: 'supplier', type: 'string', label: 'Supplier', required: true },
          fld_amount: { slug: 'amount', type: 'number', label: 'Order Total ($)', required: true, minimum: 0 },
        },
      },
    },
    queries: {
      qry_sku_count: { entityId: 'ent_inventory', aggregate: 'count' },
      qry_expiring_3d: {
        entityId: 'ent_inventory',
        filter: { op: 'lte', fieldId: 'fld_expiry', value: '$today+3d' },
        aggregate: 'count',
      },
    },
    approvalRules: [
      {
        id: 'rule_high_order',
        entityId: 'ent_orders',
        trigger: ['create', 'update'],
        predicate: { op: 'gt', fieldId: 'fld_amount', value: 500 },
        approverRole: 'owner',
        naturalLanguage: 'When a supplier order is over $500, ask John for approval.',
      },
    ],
    aiTasks: {
      ai_scan_invoice: {
        label: 'Scan Supplier Invoice',
        instructions: 'Extract item name, quantity, and expiry date from the uploaded supplier invoice photo.',
        targetEntityId: 'ent_inventory',
        maxCostMicrocents: 5000,
      },
    },
    cards: [
      {
        id: 'crd_stock',
        title: 'Daily Stock & Expiry',
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId: 'vw_overview',
        views: [
          {
            id: 'vw_overview',
            label: 'Overview',
            blocks: [
              {
                id: 'b1',
                schemaVersion: 1,
                type: 'metric-row',
                props: {
                  items: [
                    { label: 'Items Tracked', queryId: 'qry_sku_count' },
                    { label: 'Expiring in 3 Days', queryId: 'qry_expiring_3d', variant: 'warning' },
                  ],
                },
              },
              {
                id: 'b2',
                schemaVersion: 1,
                type: 'form',
                props: {
                  title: 'Quick Stock Check-In',
                  mode: 'create',
                  entityId: 'ent_inventory',
                  fieldIds: ['fld_item_name', 'fld_category', 'fld_qty', 'fld_expiry'],
                  aiTaskId: 'ai_scan_invoice',
                },
              },
              {
                id: 'b3',
                schemaVersion: 1,
                type: 'table',
                props: {
                  title: 'Current Inventory',
                  entityId: 'ent_inventory',
                  fieldIds: ['fld_item_name', 'fld_category', 'fld_qty', 'fld_expiry'],
                  rowActions: ['edit', 'delete', 'open_detail'],
                  detailViewId: 'vw_item_detail',
                  showAttribution: true,
                  pageSize: 25,
                },
              },
            ],
          },
          {
            id: 'vw_item_detail',
            label: 'Item Details',
            kind: 'detail',
            entityId: 'ent_inventory',
            blocks: [
              {
                id: 'b4',
                schemaVersion: 1,
                type: 'form',
                props: {
                  title: 'Update Stock Item',
                  mode: 'edit',
                  entityId: 'ent_inventory',
                  fieldIds: ['fld_item_name', 'fld_category', 'fld_qty', 'fld_expiry'],
                },
              },
            ],
          },
        ],
      },
      {
        id: 'crd_profit',
        title: 'Owner Profit & Margin',
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
        social: { reactionsEnabled: false, celebrateMilestones: false },
        defaultViewId: 'vw_margin',
        views: [
          {
            id: 'vw_margin',
            label: 'Weekly Margin',
            blocks: [
              {
                id: 'b5',
                schemaVersion: 1,
                type: 'chart',
                props: {
                  chartType: 'bar',
                  title: 'Weekly Supplier Orders',
                  entityId: 'ent_orders',
                  xFieldId: 'fld_supplier',
                  yFieldId: 'fld_amount',
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

export function buildSeedHealthDocument() {
  return {
    format: 'space-mango-document',
    version: '3.1',
    spaceId: 'spc_health_01',
    name: 'Health & Meals',
    icon: 'heart',
    theme: 'mango',
    remixable: true,
    entities: {
      ent_meals: {
        slug: 'meals',
        label: 'Meals',
        fields: {
          fld_meal_name: { slug: 'meal_name', type: 'string', label: 'Meal', required: true },
          fld_calories: { slug: 'calories', type: 'number', label: 'Calories', minimum: 0 },
          fld_meal_date: { slug: 'meal_date', type: 'date', label: 'Date' },
        },
      },
    },
    queries: {
      qry_meal_count: { entityId: 'ent_meals', aggregate: 'count' },
      qry_total_calories: { entityId: 'ent_meals', fieldId: 'fld_calories', aggregate: 'sum' },
    },
    approvalRules: [],
    aiTasks: {},
    cards: [
      {
        id: 'crd_meals',
        title: 'Daily Meals & Calories',
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId: 'vw_meals',
        views: [
          {
            id: 'vw_meals',
            label: 'Today',
            blocks: [
              {
                id: 'bm1',
                schemaVersion: 1,
                type: 'metric-row',
                props: {
                  items: [
                    { label: 'Meals Logged', queryId: 'qry_meal_count' },
                    { label: 'Total Calories', queryId: 'qry_total_calories' },
                  ],
                },
              },
              {
                id: 'bm2',
                schemaVersion: 1,
                type: 'table',
                props: {
                  title: 'Meal Log',
                  entityId: 'ent_meals',
                  fieldIds: ['fld_meal_name', 'fld_calories', 'fld_meal_date'],
                },
              },
            ],
          },
        ],
      },
    ],
  };
}
